import { CONTROL_API_VERSION, CONTROL_LIMITS, ControlError, INSTANCE_HEADERS, type ControlAction, type ControlDiscovery, type ControlInstance } from './protocol';
import { setTimeout as delay } from 'node:timers/promises';
import { ownerOnlyDiscoveryAccess, processIsRunning, readControlDiscovery, type DiscoveryAccess } from './discovery';
import type { ControlQueueEnvelope } from './queue';
import { parseControlLibraryQuery } from './library';
import { parseControlRoomAction, type ControlRoomAction } from './room';
import { CONTROL_QUIT_OPERATION, CONTROL_INSTALL_OPERATION, CONTROL_PLAYBACK_OPERATIONS, parseControlOperation } from './operations';
import { parseControlHomeAssistantStatus } from './home-assistant';

export type ControlReply={ok:true;instance:ControlInstance;result:unknown};
type FetchFn=(input:RequestInfo|URL,init?:RequestInit)=>Promise<Response>;
type ClientOptions={access?:DiscoveryAccess;fetch?:FetchFn;timeoutMs?:number;isRunning?:(pid:number)=>boolean;endpoint?:string;trace?:(message:string)=>void};
const record=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
const messages:Partial<Record<ControlError['code'],string>>={
  unauthorized:'The running host rejected local control authorization.', 'request-denied':'The running host rejected this control client.',
  'invalid-request':'The control request was rejected.', 'not-found':'The control API resource is unavailable.', 'unsupported':'This host does not support the requested control action.',
  'busy':'The local control API is busy.', 'timed-out':'The local control API did not respond in time.', 'adapter-failed':'The host could not complete the control operation.',
  'body-too-large':'The control request exceeds the host limit.', 'response-too-large':'The host snapshot exceeds the control API response limit.',
  'stale-cursor':'The library changed. Repeat the search without its previous cursor.',
  'unsafe-discovery':'The private profile resource could not be verified.',
};
function failure(status:number,value:unknown,authenticated:boolean):ControlError{
  const code=record(value)&&record(value.error)&&typeof value.error.code==='string'&&Object.hasOwn(messages,value.error.code)?value.error.code as ControlError['code']:
    status===401?'unauthorized':status===403?'request-denied':status===429?'busy':status===504?'timed-out':status===501?'unsupported':'unavailable';
  const detail = authenticated && record(value) && record(value.error) && typeof value.error.message === 'string' && value.error.message.length <= 500
    ? value.error.message : undefined;
  return new ControlError(code,detail ?? messages[code] ?? 'The local control API is unavailable.');
}

/** Discovery and responses must identify the same running owner/profile instance. */
export class LocalControlClient{
  private readonly timeoutMs:number;
  constructor(private readonly profileDirectory:string,private readonly options:ClientOptions={}){
    this.timeoutMs=options.timeoutMs??CONTROL_LIMITS.deadlineMs;
    if(!Number.isInteger(this.timeoutMs)||this.timeoutMs<20||this.timeoutMs>60000)throw new ControlError('invalid-request','Invalid control client timeout.');
  }
  private async discover():Promise<ControlDiscovery>{
    const value=await readControlDiscovery(this.profileDirectory,this.options.access??ownerOnlyDiscoveryAccess);
    if(!(this.options.isRunning??processIsRunning)(value.pid))throw new ControlError('not-running','The discovered host process is no longer running.');
    if (this.options.endpoint && this.options.endpoint !== 'http://127.0.0.1:' + value.port)
      throw new ControlError('unsafe-discovery', 'The endpoint does not match this profile. Choose the correct profile or remove the endpoint override.');
    return value;
  }
  async hasDiscoveredHost(): Promise<boolean> {
    try { await this.discover(); return true; }
    catch (error) {
      if (error instanceof ControlError && error.code === 'not-running') return false;
      throw error;
    }
  }
  private async request(d:ControlDiscovery,path:string,payload?:object):Promise<ControlReply>{
    const resource = path.split('?')[0];
    const maxBytes = resource === '/v1/settings' || resource === '/v1/settings/definitions'
      ? CONTROL_LIMITS.settingsResponseBytes : CONTROL_LIMITS.responseBytes;
    const method = payload ? 'POST' : 'GET';
    const started = Date.now();
    this.options.trace?.(method + ' ' + resource);
    const controller=new AbortController();let expired=false,timer:ReturnType<typeof setTimeout>|undefined;
    const deadline=new Promise<never>((_resolve,reject)=>{timer=setTimeout(()=>{expired=true;controller.abort();reject(new ControlError('timed-out','The local control API did not respond in time.'));},this.timeoutMs);});
    const work=(async()=>{
      let response:Response;
      try{response=await(this.options.fetch??fetch)(`http://127.0.0.1:${d.port}${path}`,{method,
        headers:{Authorization:'Bearer '+d.token,Accept:'application/json',...(payload?{'Content-Type':'application/json'}:{})},
        ...(payload?{body:JSON.stringify(payload)}:{}),redirect:'error',credentials:'omit',cache:'no-store',signal:controller.signal});}
      catch{throw new ControlError(expired?'timed-out':'unavailable',expired?'The local control API did not respond in time.':'The discovered local control API could not be reached.');}
      this.options.trace?.(method + ' ' + resource + ' -> ' + response.status + ' (' + (Date.now() - started) + ' ms)');
      if(expired){void response.body?.cancel().catch(()=>{});throw new ControlError('timed-out','The local control API did not respond in time.');}
      if(!response.body||!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type')??'')||Number(response.headers.get('content-length')??0)>maxBytes){void response.body?.cancel().catch(()=>{});throw new ControlError('invalid-response','The local control API returned an invalid response.');}
      const reader=response.body.getReader(),chunks:Uint8Array[]=[];let size=0;
      const abort=()=>{void reader.cancel().catch(()=>{});};controller.signal.addEventListener('abort',abort,{once:true});
      try{for(;;){const part=await reader.read();if(part.done)break;size+=part.value.byteLength;if(size>maxBytes)throw Error();chunks.push(part.value);}}
      catch{throw new ControlError(expired?'timed-out':'invalid-response',expired?'The local control API did not respond in time.':'The local control API returned an invalid response.');}
      finally{controller.signal.removeEventListener('abort',abort);void reader.cancel().catch(()=>{});reader.releaseLock();}
      let body:unknown;try{body=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,size)));}catch{throw new ControlError('invalid-response','The local control API returned invalid JSON.');}
      const authenticated = response.headers.get(INSTANCE_HEADERS.instance) === d.instanceId &&
        response.headers.get(INSTANCE_HEADERS.profile) === d.profileId && response.headers.get(INSTANCE_HEADERS.pid) === String(d.pid);
      if (response.status !== 200) throw failure(response.status, body, authenticated);
      if (!authenticated ||
        !record(body)||body.ok!==true||!record(body.instance)||body.instance.pid!==d.pid||body.instance.instanceId!==d.instanceId||body.instance.profileId!==d.profileId||!Object.hasOwn(body,'result'))
        throw new ControlError('invalid-response','The control response does not belong to the discovered running profile.');
      return body as ControlReply;
    })();
    try{return await Promise.race([work,deadline]);}finally{if(timer)clearTimeout(timer);}
  }
  private async capabilitiesFor(d:ControlDiscovery):Promise<ControlReply>{
    const value=await this.request(d,'/v1/capabilities');
    if(!record(value.result)||value.result.apiVersion!==CONTROL_API_VERSION||!record(value.result.actions)||typeof value.result.actions.settings!=='boolean'||typeof value.result.actions.keybindings!=='boolean'||
      !Array.isArray(value.result.reads)||!['capabilities','state','settings','shortcuts'].every(item=>(value.result as {reads:unknown[]}).reads.includes(item)))
      throw new ControlError('invalid-response','The running host uses an unsupported control API contract.');
    return value;
  }
  async get(resource:'capabilities'|'state'|'settings'|'shortcuts'|'queue',includePrivatePaths=false):Promise<ControlReply>{
    const d=await this.discover(),capabilities=await this.capabilitiesFor(d);
    if(resource==='capabilities')return capabilities;
    if(resource==='queue'&&!(capabilities.result as {reads:string[]}).reads.includes('queue'))throw new ControlError('unsupported','This host does not publish a queue view.');
    return this.request(d,`/v1/${resource}`+(resource==='settings'&&includePrivatePaths?'?includePrivatePaths=true':''));
  }
  async open(action:ControlAction):Promise<ControlReply>{
    const d=await this.discover(),capabilities=await this.capabilitiesFor(d);
    if(!(capabilities.result as {actions:Record<ControlAction,boolean>}).actions[action])throw new ControlError('unsupported','This host does not provide that desktop navigation action.');
    return this.request(d,'/v1/actions',{action});
  }
  async applyQueueCommand(envelope: ControlQueueEnvelope): Promise<ControlReply> {
    const d = await this.discover(), capabilities = await this.capabilitiesFor(d);
    const advertised = (capabilities.result as { queueCommands?: unknown }).queueCommands;
    if (!Array.isArray(advertised) || !advertised.includes(envelope.command.type))
      throw new ControlError('unsupported', 'Enable queue changes in Local API and CLI preferences.');
    const reply = await this.request(d, '/v1/queue/commands', envelope);
    const outcome = reply.result;
    if (!record(outcome) || !Number.isSafeInteger(outcome.revision) || typeof outcome.revision !== 'number' || outcome.revision < 0 ||
      !(outcome.ok === true || outcome.ok === false && typeof outcome.code === 'string' && typeof outcome.message === 'string'))
      throw new ControlError('invalid-response', 'The host returned an invalid queue outcome.');
    return reply;
  }
  async library(text = '', cursor?: string, limit?: string): Promise<ControlReply> {
    const params = new URLSearchParams({ q: text, ...(cursor === undefined ? {} : { cursor }), ...(limit === undefined ? {} : { limit }) });
    parseControlLibraryQuery(params);
    const d = await this.discover(), capabilities = await this.capabilitiesFor(d);
    if (!(capabilities.result as { reads: string[] }).reads.includes('library'))
      throw new ControlError('unsupported', 'This host does not publish a library view.');
    return this.request(d, `/v1/library?${params}`);
  }
  async settingsDefinitions(key?: string): Promise<ControlReply> {
    const d = await this.discover(), capabilities = await this.capabilitiesFor(d);
    if (!(capabilities.result as { reads: string[] }).reads.includes('settings-definitions'))
      throw new ControlError('unsupported', 'This desktop does not publish setting definitions. Update KaraBooth and try again.');
    return this.request(d, '/v1/settings/definitions' + (key === undefined ? '' : '?' + new URLSearchParams({ key })));
  }
  async changeSettings(action: 'set' | 'toggle', key: string, value?: unknown): Promise<ControlReply> {
    const d = await this.discover(), capabilities = await this.capabilitiesFor(d);
    const actions = (capabilities.result as { settingsActions?: unknown }).settingsActions;
    if (!Array.isArray(actions) || !actions.includes(action))
      throw new ControlError('unsupported', 'This desktop does not support editing preferences from the CLI. Update KaraBooth and try again.');
    return this.request(d, '/v1/settings', action === 'set' ? { action, key, value } : { action, key });
  }
  async operation(command: unknown): Promise<ControlReply> {
    const value = parseControlOperation(command);
    const d = await this.discover(), capabilities = await this.capabilitiesFor(d);
    const actions = (capabilities.result as { operations?: unknown }).operations;
    if (!Array.isArray(actions) || !actions.includes(value.operation))
      throw new ControlError('unsupported', CONTROL_PLAYBACK_OPERATIONS.some(name => name === value.operation)
        ? 'Enable playback control in Local API and CLI preferences, or update KaraBooth.' : 'This desktop does not provide that operation. Update KaraBooth and try again.');
    return this.request(d, '/v1/operations', value);
  }
  async upgradeDesktop(progress?: (message: string) => void,
    localSetup?: (installed: string | undefined, available: string, quit: () => Promise<void>) => Promise<unknown>): Promise<ControlReply> {
    const discovery = await this.discover();
    const capabilities = (await this.capabilitiesFor(discovery)).result as { operations?: unknown; applicationVersion?: string };
    if (!Array.isArray(capabilities.operations) || !capabilities.operations.includes(CONTROL_INSTALL_OPERATION))
      throw new ControlError('unsupported', 'This desktop version needs its first upgrade from Preferences → Updates & Support.');

    const request = (operation: 'update.check' | 'update.download' | 'update.status') =>
      this.request(discovery, '/v1/operations', { operation });
    const waitForUpdate = async (operation: 'update.check' | 'update.download', waitMs: number) => {
      const deadline = performance.now() + waitMs;
      let reply = await request(operation);
      while (record(reply.result) && reply.result.phase === 'checking') {
        if (performance.now() >= deadline)
          throw new ControlError('timed-out', 'The desktop is still preparing the update. Check karabooth-cli update status before retrying.');
        await delay(500);
        reply = await request('update.status');
      }
      if (!record(reply.result) || typeof reply.result.phase !== 'string')
        throw new ControlError('invalid-response', 'The desktop returned an invalid update status.');
      const { phase, version, installable, message } = reply.result;
      if (phase === 'unavailable' || phase === 'idle' || phase === 'error')
        throw new ControlError('adapter-failed', typeof message === 'string' ? message : 'The update could not be prepared. Check the desktop update status.');
      return { reply, phase, version, installable };
    };

    progress?.('Checking for a signed KaraBooth update…');
    const checked = await waitForUpdate('update.check', 630_000);
    if (checked.phase === 'current')
      return { ...checked.reply, result: { phase: 'current', version: capabilities.applicationVersion, message: 'KaraBooth is already up to date.' } };
    if ((checked.phase !== 'available' && checked.phase !== 'downloaded') || typeof checked.version !== 'string' || typeof checked.installable !== 'boolean')
      throw new ControlError('invalid-response', 'The desktop did not identify an update package.');
    if (!checked.installable)
      throw new ControlError('unsupported', 'Use update download and extract the verified portable ZIP from Preferences → Updates & Support.');

    if (localSetup) {
      const operations = capabilities.operations;
      const result = await localSetup(capabilities.applicationVersion, checked.version, async () => {
        if (!operations.includes(CONTROL_QUIT_OPERATION))
          throw new ControlError('unsupported', 'Quit KaraBooth before starting Windows Setup.');
        const response = await this.request(discovery, '/v1/operations', { operation: CONTROL_QUIT_OPERATION });
        if (!record(response.result) || response.result.phase !== 'quit-requested')
          throw new ControlError('invalid-response', 'KaraBooth did not confirm shutdown.');
      });
      return { ...checked.reply, result };
    }
    if (checked.phase === 'available') {
      progress?.(`Downloading and verifying KaraBooth ${checked.version}…`);
      const downloaded = await waitForUpdate('update.download', 630_000);
      if (downloaded.phase !== 'downloaded' || downloaded.version !== checked.version || downloaded.installable !== true)
        throw new ControlError('busy', 'The selected update changed. Check the desktop update status before retrying.');
    }
    const install = parseControlOperation({ operation: CONTROL_INSTALL_OPERATION, version: checked.version });
    const reply = await this.request(discovery, '/v1/operations', install);
    if (!record(reply.result) || reply.result.phase !== 'install-requested' || reply.result.version !== checked.version)
      throw new ControlError('invalid-response', 'The desktop did not confirm the installer request. Check the installed version before retrying.');
    return reply;
  }
  async room(action?: ControlRoomAction): Promise<ControlReply> {
    const d = await this.discover(), capabilities = await this.capabilitiesFor(d);
    if (!(capabilities.result as { reads: string[] }).reads.includes('room'))
      throw new ControlError('unsupported', 'This host does not publish room status.');
    const actions = (capabilities.result as { roomActions?: unknown }).roomActions;
    if (action && (!Array.isArray(actions) || !actions.includes(action.action)))
      throw new ControlError('unsupported', 'This host does not support that room action.');
    return this.request(d, '/v1/room', action && parseControlRoomAction(action));
  }
  async homeAssistant(includeToken = false): Promise<ControlReply> {
    const discovery = await this.discover();
    const capabilities = await this.capabilitiesFor(discovery);
    if (!(capabilities.result as {reads: string[]}).reads.includes('home-assistant')) {
      throw new ControlError('unsupported', 'This host does not publish Home Assistant bridge settings.');
    }
    const suffix = includeToken ? '?includeToken=true' : '';
    const reply = await this.request(discovery, `/v1/home-assistant${suffix}`);
    return { ...reply, result: parseControlHomeAssistantStatus(reply.result, includeToken) };
  }
}
