import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { parseDocument } from 'yaml';
import { controlSettingsDefinitions } from '../control/settings';
import { ControlError } from '../control/protocol';
import type { ImmediateControlOperation } from '../control/operations';
import type { Settings } from '../domain/settings';
import type { SettingsSection } from '../domain/app-action';
import { QUEUE_DISPLAY_ACTIONS } from '../shared/singer-queue-display';
import type { ApplicationMenuAction } from './application-menu';

type Group = 'controls' | 'sensors';
type EntityOption = { name: string; enabled: boolean };
type Choice = { type: 'select'; options: string[] } | { type: 'number'; min: number; max: number; step: number } |
  { type: 'switch' | 'button' | 'sensor' };
type Entity = Choice & {
  id: string; name: string; value?: string | boolean | number | null;
  category?: 'config' | 'diagnostic';
};
export type EntityProjection = { entities: Entity[]; legacy_entities: Record<string, string> };
export type HostControl =
  | { menu: ApplicationMenuAction }
  | { setting: string; value: boolean | number | string }
  | { operation: ImmediateControlOperation }
  | { share: 'openLink' | 'copyLink' | 'copyQr' }
  | { resume: true };
type Definition = {
  group: Group; name: string; choice?: Choice;
  read?: (snapshot: EntitySnapshot) => Entity['value'];
  write?: (value: string) => HostControl;
  category?: Entity['category'];
  requiresRoom?: boolean;
};
export type EntitySnapshot = {
  settings: Settings; device: string; position: number; duration: number;
  key: number | null; tempo: number | null; recovery: boolean; invalid: number; incidents: number;
};
const definitions = new Map<string, Definition>();
function register(id: string, definition: Definition) {
  if (!/^[a-z][a-z0-9_]{0,63}$/.test(id) || definitions.has(id)) throw new Error('Unexpected HA entity ID ' + id);
  definitions.set(id, definition);
}
const snake = (key: string) => key.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/[.-]/g, '_').toLowerCase();
const label = (key: string) => snake(key).replace(/_/g,' ').replace(/^./, s => s.toUpperCase()).replace(/\bqr\b/g,'QR');
const legacy = {
  controls: ['live_queue','start_live_queue','stop_live_queue','playback','bumper_music','refresh'],
  sensors: ['live_queue_qr','singer_screen','host_online','queue_truncated','application_version','room_state','join_url',
    'queued_requests','pending_requests','playback_state','song_title','artist','singer'],
};
for (const group of ['controls','sensors'] as const) for (const id of legacy[group])
  register(id, { group, name: label(id).replace('Live queue','Live Queue').replace(' url',' URL') });

function button(id: string, name: string, command: HostControl, config = false) {
  register(id,{ group: 'controls', name, choice: { type: 'button' }, write: () => command,
    requiresRoom: 'share' in command || 'resume' in command, ...(config && { category: 'config' }) });
}
const menus: Record<string, ApplicationMenuAction> = {
  library_search: 'search', import_video: 'importVideo', import_directory: 'importDirectory', import_cdg: 'importCdg',
  save_session: 'backupShow', load_session: 'restoreShow', import_configuration: 'importConfiguration',
  export_configuration: 'exportConfiguration', end_show: 'endShow', show_invalid_tracks: 'showInvalidTracks',
  show_incident_logs: 'toggleIncidentLogs', show_event_logs: 'toggleEventLogs', sources: 'showSources',
  preferences: 'preferences', shortcuts: 'keybindings', check_for_updates: 'checkDesktopUpdate',
  show_host_window: 'showHostWindow', show_singer_display: 'singerDisplay', toggle_host_fullscreen: 'toggleHostFullscreen',
  toggle_singer_fullscreen: 'toggleFullscreen', zoom_in: 'zoomIn', zoom_out: 'zoomOut', reset_zoom: 'resetZoom',
  reset_visible_panels: 'resetVisiblePanels', choose_visible_panels: 'chooseVisiblePanels', save_workspace_view: 'saveWorkspaceView',
  key_and_tempo: 'showTrackAdjustments', cycle_appearance: 'cycleAppearance', cycle_accent: 'cycleAccent',
  queue_move_up: 'queueMoveUp', queue_move_down: 'queueMoveDown', queue_move_to_front: 'queuePromote',
  queue_remove: 'queueRemove', documentation: 'documentation', about: 'about',
  about_publisher: 'aboutPublisher', whats_new: 'whatsNew', get_mobile_app: 'getMobileApp',
  appearance_preferences: 'settings:appearance', queue_preferences: 'settings:queue',
  controller_preferences: 'settings:remote-host', display_preferences: 'settings:displays',
  queue_display_preferences: 'settings:queue-display', home_assistant_preferences: 'settings:home-assistant',
  update_preferences: 'settings:updates', cli_preferences: 'settings:cli', cache_preferences: 'settings:library',
};
for (const [id,menu] of Object.entries(menus)) button(id,id === 'end_show' ? 'End show (confirm on host)' : label(id),{menu});
for (const action of QUEUE_DISPLAY_ACTIONS)
  button('queue_display_' + snake(action), 'Queue display ' + label(action).toLowerCase(), {menu:{type:'queueDisplay',action}});
button('resume_live_queue','Resume Live Queue',{resume:true});
button('open_queue_link','Open Live Queue URL on host',{share:'openLink'});
button('copy_queue_link','Copy Live Queue URL on host',{share:'copyLink'});
button('copy_queue_qr','Copy Live Queue QR image on host',{share:'copyQr'});
button('refresh_local_library', 'Refresh Local Library', { operation: { operation: 'library.refresh-local' } });
button('refresh_discover_metadata', 'Refresh Discover Metadata', { operation: { operation: 'library.refresh' } });
button('copy_controller_url','Copy controller URL on host',{operation:{operation:'controller.copy-url'}});
button('view_live_controller','Open controller on host',{operation:{operation:'controller.open'}});
register('playback_seek', {
  group: 'controls', name: 'Seek to second', choice: {type:'number',min:0,max:86400,step:1},
  read: s => s.duration > 0 && s.position <= 86400 ? Math.floor(s.position) : null,
  write: value => ({operation: {operation:'playback.seek',position:Number(value)}}),
});
for (const name of ['play','pause','stop','restart','skip','mute','volume-up','volume-down'] as const)
  button('playback_' + snake(name), label(name), { operation: { operation: 'playback.' + name } as ImmediateControlOperation });
for (const seconds of [10,60] as const) for (const direction of ['rewind','forward'] as const)
  button(direction + '_' + seconds, label(direction) + ' ' + seconds + ' seconds', {
    operation: { operation: direction === 'forward' ? 'playback.forward' : 'playback.rewind', seconds },
  });
for (const kind of ['key','tempo'] as const) {
  register(kind, { group:'controls',name:kind === 'key' ? 'Key (semitones)' : 'Tempo (%)',
    choice:{type:'number', min:kind === 'key' ? -6 : 75, max:kind === 'key' ? 6 : 125, step:1},
    read:s => s[kind], write:value => ({operation:{operation: kind === 'key' ? 'key.set' : 'tempo.set',value:Number(value)}}) });
  for (const action of ['check','reset'] as const)
    button(kind + '_' + action,label(action)+' '+kind,{operation:{operation: (kind + '.' + action) as 'key.check'|'key.reset'|'tempo.check'|'tempo.reset'}});
  for (const scope of ['track','singer'] as const)
    button(kind + '_save_' + scope, 'Save ' + kind + ' for ' + scope, {operation:{
      operation:kind === 'key' ? 'key.save' : 'tempo.save',scope,
    }});
}

// An explicit allowlist prevents future security/consent preferences from
// automatically becoming network-readable or writable. Other settings open
// the corresponding editor on the host and never publish a stored value.
const ordinary = new Set([
  'hostZoom','showRoomQr','hostPreviewPosition','autoStartQueued','autoAdvance','bumperOnLaunch','bumperResumeEnabled',
  'bumperFadeMs','bumperFadeOutMs','displayLogoSize','displayLogoPosition','bannerEnabled','bannerPosition','bannerOnLaunch',
  'latestTrackDays','showQueueBetweenSongs','showIntermissionPoints','showIntermissionSongsSung','queueDisplayContent',
  'showQueueDisplayPoints','showQueueDisplaySongsSung','queueDisplayLargeText','queueDisplayAutoCycle','showQueueCountdown',
  'includeBuiltInBumpers','applauseEnabled','applauseVolume','pointsEnabled','fontFamily','appearance','accentColor',
  'autoApprove','rotationMode','maxFutureRequestsPerSinger','layout','metadataFormat','masterVolume','bumperVolume',
  'bumperMuted','autoBumper','showNextSingers','showDisplayLogo','singerDisplayFullscreen','lyricBackdrop','cdgSmoothing',
  'pauseIntervalSeconds','showUnavailableSources',
]);
function sectionFor(key: string): SettingsSection {
  if (/liveQueue|hostHandle|QueueManagement|photoReview|roomQrUrl|mobileRoom/i.test(key)) return 'queue';
  if (/singerScreen/i.test(key)) return 'singer-display';
  if (/^karaokeNerds(AutoCache|Artists|Brands)$/.test(key)) return 'karaoke-nerds-cache';
  if (/^ratingProfile/.test(key)) return 'ratings';
  if (/^khostBridge/.test(key)) return 'external-configuration';
  if (/^retainRemoteMedia|^karaokeNerdsCacheDirectory|^ytDlp/.test(key)) return 'library';
  if (/incident|desktopUpdate|activity/i.test(key)) return 'updates';
  if (/boothName|banner|logo|backdrop|cdgSmoothing/i.test(key)) return 'singer-display';
  if (/audio|bumper/i.test(key)) return 'audio';
  if (/blacklist/i.test(key)) return 'blacklist';
  if (/youtube/i.test(key)) return 'youtube';
  if (/local.*Control/i.test(key)) return 'api';
  if (/library|metadata|source|catalog/i.test(key)) return 'library';
  if (/host|layout/i.test(key)) return 'appearance';
  return 'general';
}
for (const d of controlSettingsDefinitions(new URLSearchParams(),true).definitions) {
  const key = d.key, id = snake(key);
  const [field,member] = key.split('.');
  if (key === 'settingsVersion' || key === 'hostSetupPending') {
    register(id, {group:'sensors',name:label(key),choice:{type:'sensor'},category:'diagnostic',read:s => s.settings[key]});
    continue;
  }
  const allowed = d.writable && (ordinary.has(key) || ['hostVisiblePanels','hostPanelSizes'].includes(field));
  const percent = d.maximum === 1 && d.minimum === 0;
  const choice: Choice | undefined = d.type === 'boolean' ? {type:'switch'} :
    d.choices && (d.type === 'number' || d.type === 'string') ? { type:'select',options:d.choices.map(String) } :
    d.type === 'number' && d.minimum !== undefined && d.maximum !== undefined ?
      {type:'number',min:d.minimum,max:percent ? 100 : d.maximum,step:1} : undefined;
  if (key === 'liveQueueRoomCode') {
    button('edit_'+id,'Choose next room code on host',{menu:'settings:queue'},true);
    continue;
  }
  if (!allowed || !choice) {
    button('edit_'+id,'Edit '+label(key).toLowerCase()+' on host',{menu:'settings:'+sectionFor(key) as ApplicationMenuAction},true);
    continue;
  }
  register(id,{group:'controls',name:label(key)+(percent?' (%)':''),choice,category:'config',
    read:({settings}) => {
      const parent = settings[field as keyof Settings];
      const value = member ? (parent as Record<string,unknown>)[member] : parent;
      if (choice.type === 'select') return choice.options.includes(String(value)) ? String(value) : null;
      if (typeof value === 'number') return percent ? Math.round(value*100) : value;
      return typeof value === 'boolean' ? value : null;
    },
    write:raw => ({setting:key,value:d.type === 'boolean' ? raw === 'true' :
      d.type === 'number' ? Number(raw)/(percent ? 100 : 1) : raw}),
  });
}
for (const [id, field] of Object.entries({device_name:'device', playback_position:'position', playback_duration:'duration',
  recovery_available:'recovery', invalid_tracks:'invalid', incident_count:'incidents'} as const))
  register(id,{group:'sensors',name:label(id), choice:{type:'sensor'},category:'diagnostic',
    read:s => typeof s[field] === 'boolean' ? String(s[field]) : s[field] as string|number});

type Options = Map<string, EntityOption>;
const defaults = () => new Map(Array.from(definitions,([id,{name}]) => [id,{ name, enabled:true }]));
function object(value: unknown): value is Record<string,unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
}
const invalid = () => new ControlError('invalid-request','Check home-assistant.yaml for duplicate IDs, unknown fields or invalid names and booleans.');
export function parseEntityOptions(text: string): Options {
  if (Buffer.byteLength(text) > 65536) throw invalid();
  let input: unknown;
  try {
    const document = parseDocument(text, { schema:'core', uniqueKeys:true, merge:false });
    if (document.errors.length || document.warnings.length) throw invalid();
    input = document.toJS({maxAliasCount:0});
  } catch { throw invalid(); }
  if (!object(input) || Object.keys(input).length !== 1 || !object(input.entities) ||
    Object.keys(input.entities).some(key => key !== 'controls' && key !== 'sensors')) throw invalid();
  const result = defaults();
  for (const group of ['controls','sensors'] as const) {
    const records = input.entities[group];
    if (!object(records)) throw invalid();
    for (const [id, rows] of Object.entries(records)) {
      if (definitions.get(id)?.group !== group || !Array.isArray(rows) || rows.length !== 1) throw invalid();
      const item: unknown = rows[0];
      if (!object(item) || Object.keys(item).length !== 2 || typeof item.name !== 'string' ||
        !item.name.trim() || item.name.length > 64 || /[\p{Cc}\p{Cs}]/u.test(item.name) || typeof item.enabled !== 'boolean') throw invalid();
      result.set(id,{name:item.name.trim(),enabled:item.enabled});
    }
  }
  return result;
}
export function defaultEntityYaml() {
  const lines = ['# KaraBooth · Home Assistant','# Edit names or set enabled to false. Save, then use Edit > Reload Home Assistant Options.',
    '# Keep IDs unchanged. Omitted IDs use their defaults. Names are visible to your MQTT broker.',
    '# Buttons marked "on host" open a local editor for private or complex options.','entities:'];
  for (const group of ['controls','sensors'] as const) {
    lines.push('  '+group+':');
    for (const [id,item] of defaults()) if (definitions.get(id)!.group === group)
      lines.push('    '+id+':','      - name: '+JSON.stringify(item.name),'        enabled: true');
  }
  return lines.join('\n')+'\n';
}

export class HomeAssistantEntities {
  private options = defaults();
  constructor(readonly file: string) {}
  async load(create = false) {
    let stat;
    try { stat = await lstat(this.file); }
    catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw invalid();
      if (create) {
        const file = await open(this.file,'wx',0o600);
        try { await file.writeFile(defaultEntityYaml()); } finally { await file.close(); }
      }
      this.options = defaults();
      return;
    }
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size > 65536) throw invalid();
    const file = await open(this.file, constants.O_RDONLY | (process.platform === 'win32' ? 0 : constants.O_NOFOLLOW));
    try {
      const held = await file.stat();
      if (stat.dev !== held.dev || stat.ino !== held.ino || held.size > 65536) throw invalid();
      const buffer = Buffer.alloc(65537);
      const {bytesRead} = await file.read(buffer);
      if (bytesRead !== held.size || bytesRead > 65536) throw invalid();
      const source = new TextDecoder('utf-8',{fatal:true}).decode(buffer.subarray(0,bytesRead));
      // An invalid edit must still be openable so the host can fix it.
      if (!create) this.options = parseEntityOptions(source);
    } finally { await file.close(); }
  }
  list() {
    return [...this.options].map(([id,option]) => ({id,group:definitions.get(id)!.group,...option}));
  }
  enabled(id: string) { return this.options.get(id)?.enabled === true; }
  private available(id: string, allowRoom: boolean) {
    if (!this.enabled(id)) return false;
    if (!definitions.get(id)?.requiresRoom) return true;
    if (!allowRoom) return false;
    return id === 'resume_live_queue' ? this.enabled('start_live_queue') : this.enabled('live_queue');
  }
  project(snapshot: EntitySnapshot, hostControl: boolean, allowRoom = false): EntityProjection {
    const entities: Entity[] = [];
    const legacy_entities: Record<string,string> = {};
    for (const [id,{name,enabled}] of this.options) {
      if (!enabled || !this.available(id,allowRoom)) continue;
      const definition = definitions.get(id)!;
      if (!definition.choice) { legacy_entities[id] = name; continue; }
      if (!hostControl && definition.group === 'controls') continue;
      entities.push({id,name,...definition.choice,category:definition.category,value:definition.read?.(snapshot)});
    }
    return {entities,legacy_entities};
  }
  command(id: string, raw: string, allowRoom = false): HostControl {
    const definition = definitions.get(id);
    if (!definition?.write || !this.available(id,allowRoom)) throw invalid();
    const choice = definition.choice;
    if (typeof raw !== 'string' || !choice ||
      choice.type === 'switch' && raw !== 'true' && raw !== 'false' ||
      choice.type === 'button' && raw !== 'press' ||
      choice.type === 'select' && !choice.options.includes(raw) ||
      choice.type === 'number' && (!/^-?(0|[1-9]\d*)$/.test(raw) || String(Number(raw)) !== raw ||
        !Number.isSafeInteger(Number(raw)) || Number(raw)<choice.min || Number(raw)>choice.max)) throw invalid();
    return definition.write(raw);
  }
}
