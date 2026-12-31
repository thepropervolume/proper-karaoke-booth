import { validAdditionalSingers } from '../domain/performers';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import packageInfo from '../../package.json';
import { DEFAULT_SHORTCUTS, SHORTCUT_ACTIONS } from '../domain/shortcuts';
import { LocalControlClient, type ControlReply } from './client';
import { bundledDesktop, closedDesktopUpdate, windowsUpgrade } from './closed-desktop-update';
import { defaultControlProfile, loadCliConfig } from './cli-config';
import { validateOptions, modes, type Options } from './windows-upgrade';
import { grammar, setupKeys, setupFlags, helpFor, parseCli, type CliFormat } from './cli-grammar';
import { formatControlCompletions, renderControlCompletion } from './cli-completion';
import { controlCompletionUpdateHint, installControlCompletion, resolveCompletionShell } from './cli-completion-install';
import { formatCliOutput } from './cli-output';
import type { DiscoveryAccess } from './discovery';
import { CONTROL_QUIT_OPERATION, CONTROL_SHOW_END_OPERATION, CONTROL_SHOW_STATUS_OPERATION } from './operations';
import { CONTROL_LIMITS, ControlError } from './protocol';
import { parseControlQueueEnvelope } from './queue';
import { parseControlRoomAction } from './room';
import { controlHomeAssistantTokenJson } from './home-assistant';

declare const __CONTROL_BUILD_COMMIT__: string;
declare const __CONTROL_BUILD_DATE__: string;
const build = {
  version: packageInfo.version,
  commit: typeof __CONTROL_BUILD_COMMIT__ === 'string' ? __CONTROL_BUILD_COMMIT__ : 'unknown',
  buildDate: typeof __CONTROL_BUILD_DATE__ === 'string' ? __CONTROL_BUILD_DATE__ : 'unknown',
};
export { defaultControlProfile };
export const CONTROL_CLI_EXIT = { ok: 0, service: 1, usage: 2, invalidResponse: 65,
  notRunning: 69, unsupported: 69, retry: 75, access: 77 } as const;
export const CONTROL_CLI_HELP = helpFor([], grammar);
type CliIO = {
  out?: (text: string) => void; err?: (text: string) => void; env?: NodeJS.ProcessEnv; platform?: NodeJS.Platform;
  home?: string; cwd?: string; isTTY?: boolean; access?: DiscoveryAccess; fetch?: typeof fetch;
  isRunning?: (pid: number) => boolean; input?: AsyncIterable<Buffer | string>; offlineUpdate?: typeof closedDesktopUpdate; parentShell?: () => Promise<string>;
};

const invalid = (message: string) => new ControlError('invalid-request', message);
const invalidResponse = () => new ControlError('invalid-response', 'The desktop returned unexpected data. Update both the app and the CLI.');
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const queueTypes = { accept: 'accept', reject: 'rejectRequest', remove: 'removeRequest', move: 'moveRequest', promote: 'promoteRequest' } as const;

async function readQueueInput(argument: string, input: AsyncIterable<Buffer | string>): Promise<unknown> {
  const failure = () => invalid('Queue JSON must fit within 2048 UTF-8 bytes.');
  let text = argument;
  if (argument === '-') {
    const chunks: Buffer[] = [];
    let bytes = 0;
    for await (const chunk of input) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      bytes += buffer.length;
      if (bytes > CONTROL_LIMITS.requestBytes) throw failure();
      chunks.push(buffer);
    }
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, bytes)); }
    catch { throw invalid('Queue JSON must be valid UTF-8.'); }
  } else if (Buffer.byteLength(argument) > CONTROL_LIMITS.requestBytes) throw failure();
  try { return JSON.parse(text); }
  catch { throw invalid('Provide the queue command as JSON. See karabooth-cli queue command --help.'); }
}

function exitFor(error: ControlError): number {
  switch (error.code) {
    case 'not-running': case 'disabled': case 'unavailable': case 'not-found': case 'unsupported': return CONTROL_CLI_EXIT.notRunning;
    case 'unauthorized': case 'request-denied': case 'unsafe-discovery': return CONTROL_CLI_EXIT.access;
    case 'invalid-response': case 'response-too-large': return CONTROL_CLI_EXIT.invalidResponse;
    case 'invalid-request': case 'body-too-large': return CONTROL_CLI_EXIT.usage;
    case 'busy': case 'timed-out': case 'stale-cursor': return CONTROL_CLI_EXIT.retry;
    default: return CONTROL_CLI_EXIT.service;
  }
}

function errorHint(error: ControlError): string | undefined {
  switch (error.code) {
    case 'not-running': case 'disabled': case 'unavailable': return 'Open KaraBooth, enable Local API in Preferences, and run karabooth-cli status.';
    case 'unauthorized': case 'unsafe-discovery': return 'Choose the matching desktop profile and check its owner-only discovery file.';
    case 'timed-out': case 'busy': return 'Check the current desktop state before retrying any change.';
    case 'invalid-response': return 'Check that the CLI and desktop versions are compatible.';
  }
}

function valueAt(value: unknown, key: string): unknown {
  for (const part of key.split('.')) {
    if (!record(value) || !Object.hasOwn(value, part)) throw invalid(`Unknown key ${key}. Use the list or explain command to find available keys.`);
    value = value[part];
  }
  return value;
}

function pageNumber(value: string | undefined): number {
  if (value === undefined) return 0;
  if (!/^[0-9]+$/.test(value) || Number(value) > 1_000_000) throw invalid('Use a whole page number from 0 to 1000000.');
  return Number(value);
}

async function queueRequest(client: LocalControlClient, action: string, [id, versionId]: string[], flags: Record<string, string>, input?: CliIO['input']): Promise<ControlReply> {
  if (action === 'list') return client.get('queue');
  if (action === 'command') {
    const body = await readQueueInput(id, input ?? process.stdin);
    return client.applyQueueCommand(parseControlQueueEnvelope(body));
  }
  const additionalSingerIds = flags['--with']?.split(',').map(id => id.trim());
  if (additionalSingerIds && (flags['--co-singer'] || !flags['--singer'] || additionalSingerIds.includes(flags['--singer']) ||
      !validAdditionalSingers(additionalSingerIds, (id): id is string => typeof id === 'string' && /^[A-Za-z0-9_.:-]{1,128}$/.test(id))))
    throw invalid('Use --singer ID and --with ID,ID for up to six different singers. Run karabooth-cli singers list to find their IDs.');
  if (flags['--co-singer'] && (!flags['--singer'] || flags['--singer'] === flags['--co-singer']))
    throw invalid('Supply two different singer IDs for a duet. Run karabooth-cli singers list to find them.');
  const baseline = (await client.get('queue')).result;
  if (!record(baseline)) throw invalidResponse();
  const { revision, showId, hostEpoch } = baseline;
  const singers = { singerId: flags['--singer'] ?? null, ...(additionalSingerIds ? { additionalSingerIds } : flags['--co-singer'] || action === 'edit' ? { coSingerId: flags['--co-singer'] ?? null } : {}) };
  const adjustments = {
    ...(flags['--key'] !== undefined ? { key: /^[+-]?\d+$/.test(flags['--key']) ? Number(flags['--key']) : NaN } : {}),
    ...(flags['--tempo'] !== undefined ? { tempo: /^\d+$/.test(flags['--tempo']) ? Number(flags['--tempo']) : NaN } : {}),
  };
  const command = action === 'add' ? { type: 'request', requestId: randomUUID(), versionId: id, ...singers, ...(Object.keys(adjustments).length ? { adjustments } : {}) }
    : action === 'edit' ? { type: 'editRequest', requestId: id, versionId, ...singers }
    : action === 'reset-order' ? { type: 'resetQueueOrder' }
    : { type: queueTypes[action as keyof typeof queueTypes], requestId: id,
      ...(action === 'move' ? { beforeRequestId: flags['--before'] ?? null } : {}) };
  return client.applyQueueCommand(parseControlQueueEnvelope({ commandId: randomUUID(), showId, hostEpoch, expectedRevision: revision, command }));
}

async function settingsRequest(client: LocalControlClient, action: string, key: string, input: string, privatePaths: boolean): Promise<ControlReply> {
  if (action === 'explain') return client.settingsDefinitions(key);
  if (action === 'toggle') return client.changeSettings('toggle', key);
  if (action === 'set') {
    const definitions = (await client.settingsDefinitions(key)).result;
    if (!record(definitions) || !Array.isArray(definitions.definitions) || !record(definitions.definitions[0])) throw invalidResponse();
    const definition = definitions.definitions[0];
    if (definition.writable === false)
      throw invalid(typeof definition.reason === 'string' ? definition.reason : 'Change this setting in KaraBooth Preferences.');
    let value: unknown = input;
    if (definition.type !== 'string' && definition.type !== 'enum' && definition.type !== 'path') {
      try { value = JSON.parse(input); }
      catch { throw invalid(`Enter a valid ${definition.type} value. Run karabooth-cli settings explain ${key}.`); }
    }
    return client.changeSettings('set', key, value);
  }
  const reply = await client.get('settings', privatePaths);
  if (action === 'list') return reply;
  if (!record(reply.result)) throw invalidResponse();
  const redactedFields = reply.result.redactedFields;
  const redacted = Array.isArray(redactedFields) && redactedFields.filter(item => typeof item === 'string').some(item => item === key || item.startsWith(key + '.'));
  return { ...reply, result: { key, value: valueAt(reply.result.settings, key), ...(redacted ? { redacted: true } : {}) } };
}

async function invoke(client: LocalControlClient, parsed: ReturnType<typeof parseCli>, io: CliIO,
  updateProgress?: (message: string) => void): Promise<unknown> {
  const [group, action] = parsed.path;
  const [arg, second] = parsed.operands;
  const flags = parsed.values;
  switch (group) {
    case 'status': return { ...await client.get('capabilities'), status: 'ready' };
    case 'capabilities': case 'state': return client.get(group);
    case 'resources': return client.operation({ operation: 'resources.' + action });
    case 'collections': return client.operation({ operation: 'library.refresh' });
    case 'library':
      if (action !== 'search') return client.operation({ operation: 'library.' + action });
      if (second && flags['--cursor']) throw invalid('Choose only one cursor.');
      return client.library(arg, flags['--cursor'] ?? second, flags['--limit']);
    case 'queue': return queueRequest(client, action, parsed.operands, flags, io.input);
    case 'room': return client.room(action === 'status' ? undefined : parseControlRoomAction({ action, ...(arg ? { slug: arg } : {}) }));
    case 'controller': return client.operation({ operation: 'controller.' + action });
    case 'home-assistant': return action === 'status' ? client.homeAssistant(Boolean(flags['--include-token']))
      : client.operation({ operation: 'home-assistant.' + action });
    case 'settings': return settingsRequest(client, action, arg, second, Boolean(flags['--include-private-paths']));
    case 'open': return client.open(action as 'settings' | 'keybindings');
    case 'shortcuts': {
      if (arg && !Object.hasOwn(DEFAULT_SHORTCUTS, arg)) throw invalid('Unknown shortcut action. Run karabooth-cli shortcuts explain.');
      if (action === 'explain') return SHORTCUT_ACTIONS.filter(item => !arg || item.id === arg).map(item => ({ ...item, defaults: DEFAULT_SHORTCUTS[item.id] }));
      if (action === 'set' || action === 'reset') return client.operation({ operation: 'shortcuts.' + action, action: arg,
        ...(action === 'set' ? { bindings: second === 'none' ? [] : second.split(',') } : {}) });
      const value = await client.get('shortcuts');
      return action === 'list' ? value : { ...value, result: { action: arg, bindings: valueAt(value.result, arg) } };
    }
    case 'show': {
      if (action === 'status') return client.operation({ operation: CONTROL_SHOW_STATUS_OPERATION });
      const baseline = (await client.get('queue')).result;
      if (!record(baseline) || typeof baseline.showId !== 'string' || typeof baseline.hostEpoch !== 'string') throw invalidResponse();
      return client.operation({ operation: CONTROL_SHOW_END_OPERATION, confirmed: true, showId: baseline.showId, hostEpoch: baseline.hostEpoch });
    }
    case 'playback':
      return client.operation({ operation: 'playback.' + action,
        ...(action === 'play' && arg ? { versionId: arg } : {}),
        ...(action === 'seek' ? { position: arg.trim().length ? Number(arg) : NaN } : {}),
        ...(action === 'rewind' || action === 'forward' ? { seconds: arg ? Number(arg) : 10 } : {}) });
    case 'bumper': return client.operation({ operation: 'bumper.' + action });
    case 'quit': return client.operation({ operation: CONTROL_QUIT_OPERATION });
    case 'incidents':
    case 'invalid': {
      const operation = group + '.' + action;
      if (action === 'list') return client.operation({ operation, page: pageNumber(flags['--page']) });
      if (group === 'invalid') return client.operation({ operation, versionId: arg });
      if (action === 'add') return client.operation({ operation, name: arg, details: second });
      return client.operation({ operation, id: Number(arg), ...(action === 'feedback' ? { feedback: second } : { issueId: Number(second) }) });
    }
    case 'key':
    case 'tempo':
      return client.operation({ operation: group + '.' + action,
        ...(action === 'set' ? { value: (group === 'key' ? /^[+-]?[0-9]+$/ : /^[0-9]+$/).test(arg) ? Number(arg) : NaN } : {}),
        ...(action === 'save' ? { scope: flags['--scope'] ?? 'track' } : {}),
        ...(flags['--generation'] ? { generation: flags['--generation'] } : {}) });
    case 'singers':
      return client.operation({ operation: 'singers.list', page: pageNumber(flags['--page']) });
    case 'reports':
      return client.operation({ operation: 'reports.' + action, page: pageNumber(flags['--page']),
        ...(action === 'list' ? { period: flags['--period'] ?? 'all' } : { reportId: arg }) });
    case 'upgrade': return client.upgradeDesktop(updateProgress);
    case 'update':
      return action === 'install' ? client.upgradeDesktop(updateProgress) : client.operation({ operation: 'update.' + action });
    default: return client.operation({ operation: group + '.' + action });
  }
}

function queueOutcomeExit(code: unknown): number {
  return ['REVISION_CONFLICT', 'STALE_SHOW', 'STALE_EPOCH'].includes(String(code)) ? CONTROL_CLI_EXIT.retry : CONTROL_CLI_EXIT.service;
}

/** Talk to the running desktop with its protected discovery file. */
export async function runControlCli(args: string[], io: CliIO = {}): Promise<number> {
  const out = io.out ?? (value => process.stdout.write(value));
  const err = io.err ?? (value => process.stderr.write(value));
  const env = io.env ?? process.env;
  const isTTY = io.isTTY ?? (io.out === undefined && process.stdout.isTTY === true);
  let format: CliFormat = 'table';
  // Honor a format already present even if later CLI syntax is invalid.
  for (let index = 0; index < args.length && args[index] !== '--'; index++) {
    if (args[index] === '--json') format = 'json';
    const match = /^(?:--format|--output|-F)(?:=(.*))?$/.exec(args[index]);
    if (match) format = (match[1] ?? args[++index]) === 'json' ? 'json' : 'table';
  }
  try {
    if (args[0] === '__complete') {
      out(formatControlCompletions(grammar, args.slice(1)));
      return 0;
    }
    const parsed = parseCli(args);
    const { values, node, path, operands } = parsed;
    if (values['-F']) format = values['-F'] as CliFormat;
    if (values['-h']) {
      out(helpFor(path, node));
      if (!values['-q']) {
        const hint = await controlCompletionUpdateHint({ env, platform: io.platform ?? process.platform, home: io.home ?? homedir() });
        if (hint) err('\nKaraBooth shell completion is out of date. ' + hint + '\n');
      }
      return 0;
    }
    if (values['-v']) {
      out(format === 'json' ? formatCliOutput(build, format, false) : `karabooth-cli ${build.version}\nCommit: ${build.commit}\nBuild date: ${build.buildDate}\n`);
      return 0;
    }
    if (path[0] === 'completion') {
      const platform = io.platform ?? process.platform;
      const shell = await resolveCompletionShell(operands[0], { env, platform, parentShell: io.parentShell });
      if (path[1] === 'install') {
        const installed = await installControlCompletion(shell, { env, platform, home: io.home ?? homedir() });
        if (format === 'json') out(JSON.stringify(installed) + '\n');
        else {
          out(installed.path + '\n');
          if (!values['-q'] && installed.activation) err('To load it now, run ' + installed.activation + '\n');
        }
      } else out(renderControlCompletion(shell));
      return 0;
    }
    const config = await loadCliConfig(values, { env, platform: io.platform ?? process.platform, home: io.home ?? homedir(), cwd: io.cwd ?? process.cwd() });
    format = config.format;
    const trace = values['--verbose'] && !values['-q'] ? (message: string) => err(`karabooth-cli: ${message}\n`) : undefined;
    const client = new LocalControlClient(config.profile, { access: io.access, fetch: io.fetch, isRunning: io.isRunning, endpoint: config.endpoint, trace });
    const updateProgress = isTTY && format !== 'json' && !values['-q'] ? (message: string) => err(message + '\n') : undefined;
    const updateAction = path[0] === 'upgrade' ? 'install' : path[0] === 'update'
      ? path[1] as 'install' | 'check' | 'download' | 'status' : undefined;
    const options: Options = {};
    if (updateAction === 'install') {
      for (const name of [...setupFlags, 'location', 'destination']) if (values['--' + name]) options[name] = values['--' + name];
      try { validateOptions(options, setupKeys); }
      catch (error) { throw invalid((error as Error).message); }
      if ((io.platform ?? process.platform) !== 'win32' && Object.keys(options).some(key => !modes.some(mode => key === mode)))
        throw invalid('Scope, location and setup choices apply to Windows installations only.');
    }
    const offline = updateAction && !config.endpoint && !await client.hasDiscoveredHost();
    const local = !offline && updateAction === 'install' && !config.endpoint && process.platform === 'win32'
      ? await bundledDesktop() : undefined;
    const localWindows = local && 'kind' in local && local.kind === 'nsis';
    if (!offline && !localWindows && Object.keys(options).length)
      throw invalid('Quit KaraBooth and run the installed command locally to select Setup options.');
    const reply = offline
      ? { ok: true, result: await (io.offlineUpdate ?? closedDesktopUpdate)(updateAction!, build.version, updateProgress, undefined, options, !!updateProgress) }
      : localWindows ? await client.upgradeDesktop(updateProgress, async (installed, available, quit) => {
        if (installed !== build.version) throw invalid('The running desktop version differs. Quit it before updating.');
        return windowsUpgrade(build.version, updateProgress, options, !!updateProgress, { available, quit });
      }) : await invoke(client, parsed, io, updateProgress);
    const result = record(reply) && record(reply.result) ? reply.result : undefined;
    if (result?.ok === false) {
      if (format === 'json') err(formatCliOutput(reply, format, false));
      else err('Error: ' + formatCliOutput(result.message ?? result.error ?? 'The host rejected the operation.', 'text', false));
      return queueOutcomeExit(result.code);
    }
    const color = isTTY && !Object.hasOwn(env, 'NO_COLOR') && !values['--no-color'];
    if (path[0] === 'home-assistant' && values['--include-token']) {
      if (!record(reply) || !record(reply.instance)) throw invalidResponse();
      out(controlHomeAssistantTokenJson(reply.instance as ControlReply['instance'], reply.result, CONTROL_LIMITS.responseBytes) + '\n');
    } else out(formatCliOutput(reply, format, color));
    return CONTROL_CLI_EXIT.ok;
  } catch (error) {
    const failure = error instanceof ControlError ? error : new ControlError('adapter-failed', 'The local control request could not be completed.');
    const hint = errorHint(failure);
    if (format === 'json') err(JSON.stringify({ ok: false, error: { code: failure.code, message: failure.message, ...(hint ? { hint } : {}) } }) + '\n');
    else err('Error: ' + formatCliOutput(failure.message, 'text', false) + (hint ? hint + '\n' : ''));
    return exitFor(failure);
  }
}
