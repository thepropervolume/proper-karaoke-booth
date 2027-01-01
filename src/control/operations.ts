import { incidentActions, parseIncidentAction, type IncidentAction } from '../shared/incidents';
import { canonicalShortcut, DEFAULT_SHORTCUTS, type ShortcutAction } from '../domain/shortcuts';
import { TRACK_ADJUSTMENT_LIMITS, type TrackAdjustmentScope } from '../shared/track-adjustments';
import { ControlError } from './protocol';

export const CONTROL_READ_OPERATIONS = [
  'playback.status', 'bumper.status', 'tempo.status', 'key.status', 'singers.list', 'cache.status', 'providers.status', 'reports.list', 'reports.tracks', 'update.status', 'songbook.status',
] as const;
export const CONTROL_DESKTOP_OPERATIONS = [...incidentActions,
  'library.sources', 'library.files', 'library.add-files', 'library.add-folder', 'library.remove-file', 'library.remove-folder',
  'library.discover', 'library.refresh-local', 'library.refresh', 'resources.mobile', 'resources.studio',
  'controller.status', 'controller.settings', 'controller.open', 'controller.copy-url', 'home-assistant.edit', 'home-assistant.entities', 'home-assistant.reload', 'shortcuts.set', 'shortcuts.reset', 'songbook.open', 'update.check', 'update.download'] as const;
export const CONTROL_PLAYBACK_OPERATIONS = ['playback.play', 'playback.pause', 'playback.stop', 'playback.skip', 'playback.restart', 'playback.seek',
  'playback.rewind', 'playback.forward', 'playback.mute', 'playback.volume-up', 'playback.volume-down',
  'bumper.on', 'bumper.off', 'bumper.toggle', 'key.set', 'key.reset', 'key.save', 'key.check', 'tempo.set', 'tempo.reset', 'tempo.save', 'tempo.check'] as const;
export const CONTROL_OPERATIONS = [...CONTROL_READ_OPERATIONS, ...CONTROL_DESKTOP_OPERATIONS, ...CONTROL_PLAYBACK_OPERATIONS];

export const CONTROL_INSTALL_OPERATION = 'update.install';
export const CONTROL_QUIT_OPERATION = 'app.quit';
export const CONTROL_SHOW_END_OPERATION = 'show.end';
export const CONTROL_SHOW_STATUS_OPERATION = 'show.status';
export type ControlEndShowRequest = {
  operation: typeof CONTROL_SHOW_END_OPERATION; confirmed: true; showId: string; hostEpoch: string;
};
export type ShowEndStatus = { phase: 'idle' } |
  { phase: 'ending' | 'ended' | 'incomplete'; requestsCleared: number; message: string; remaining?: string[] };
type EmptyOperation = Exclude<typeof CONTROL_OPERATIONS[number], IncidentAction['operation'] | 'playback.play' | 'playback.seek' | 'playback.rewind' | 'playback.forward' | 'shortcuts.set' | 'shortcuts.reset' | 'reports.list' | 'reports.tracks' | 'singers.list' | 'tempo.set' | 'tempo.reset' | 'tempo.save' | 'tempo.check' | 'key.set' | 'key.reset' | 'key.save' | 'key.check'>;
export type ControlOperation = IncidentAction
  | { operation: EmptyOperation }
  | { operation: typeof CONTROL_INSTALL_OPERATION; version: string }
  | { operation: typeof CONTROL_QUIT_OPERATION }
  | { operation: typeof CONTROL_SHOW_STATUS_OPERATION }
  | ControlEndShowRequest
  | { operation: 'playback.play'; versionId?: string }
  | { operation: 'playback.seek'; position: number }
  | { operation: 'playback.rewind' | 'playback.forward'; seconds: 10 | 60 }
  | { operation: 'shortcuts.set'; action: ShortcutAction; bindings: string[] }
  | { operation: 'shortcuts.reset'; action: ShortcutAction }
  | { operation: 'reports.list'; period: 'all' | '30' | '90'; page: number }
  | { operation: 'reports.tracks'; reportId: string; page: number }
  | { operation: 'singers.list'; page: number }
  | { operation: 'tempo.set' | 'key.set'; value: number; generation?: string }
  | { operation: 'tempo.save' | 'key.save'; scope: TrackAdjustmentScope; generation?: string }
  | { operation: 'tempo.reset' | 'key.reset' | 'tempo.check' | 'key.check'; generation?: string };

export type ImmediateControlOperation = Exclude<ControlOperation, { operation: typeof CONTROL_INSTALL_OPERATION | typeof CONTROL_QUIT_OPERATION |
  typeof CONTROL_SHOW_STATUS_OPERATION | typeof CONTROL_SHOW_END_OPERATION }>;

const id = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_.:-]{1,128}$/.test(value);
const page = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 1_000_000;
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const shortcut = (value: unknown): value is ShortcutAction => typeof value === 'string' && Object.hasOwn(DEFAULT_SHORTCUTS, value);

export function parseControlOperation(value: unknown): ControlOperation {
  const reject = () => new ControlError('invalid-request', 'Invalid operation arguments. Check the command help and try again.');
  if (!record(value)) throw reject();
  const { operation } = value;
  const only = (...fields: string[]) => Object.keys(value).every(key => key === 'operation' || fields.includes(key));
  if (incidentActions.some(name => name === operation)) {
    const parsed = parseIncidentAction(value);
    if (!parsed) throw reject();
    return parsed;
  }
  if (operation === CONTROL_INSTALL_OPERATION && only('version') && typeof value.version === 'string' && /^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(value.version))
    return { operation, version: value.version };
  if (operation === CONTROL_QUIT_OPERATION && only()) return { operation };
  if (operation === CONTROL_SHOW_STATUS_OPERATION && only()) return { operation };
  if (operation === CONTROL_SHOW_END_OPERATION && only('confirmed', 'showId', 'hostEpoch') &&
    value.confirmed === true && id(value.showId) && id(value.hostEpoch))
    return { operation, confirmed: true, showId: value.showId, hostEpoch: value.hostEpoch };
  if (operation === 'playback.play' && only('versionId') && (value.versionId === undefined || id(value.versionId)))
    return { operation, ...(value.versionId === undefined ? {} : { versionId: value.versionId }) };
  if (operation === 'playback.seek' && only('position') && typeof value.position === 'number' && Number.isFinite(value.position) && value.position >= 0)
    return { operation, position: value.position };
  if (operation === 'playback.rewind' || operation === 'playback.forward') {
    if (only('seconds') && (value.seconds === 10 || value.seconds === 60)) return { operation, seconds: value.seconds };
    throw new ControlError('invalid-request', 'Choose a seek interval of 10 or 60 seconds.');
  }
  if (operation === 'shortcuts.reset' && only('action') && shortcut(value.action)) return { operation, action: value.action };
  if (operation === 'shortcuts.set' && only('action', 'bindings') && shortcut(value.action) && Array.isArray(value.bindings) && value.bindings.length <= 16) {
    try { return { operation, action: value.action, bindings: value.bindings.map(canonicalShortcut) }; }
    catch { throw new ControlError('invalid-request', 'Use a shortcut such as Control+KeyK, F8 or Space.'); }
  }
  if (operation === 'reports.list' && only('period', 'page') && (value.period === 'all' || value.period === '30' || value.period === '90') && page(value.page))
    return { operation, period: value.period, page: value.page };
  if (operation === 'reports.tracks' && only('reportId', 'page') && typeof value.reportId === 'string' && /^[a-f0-9-]{36}$/.test(value.reportId) && page(value.page))
    return { operation, reportId: value.reportId, page: value.page };
  if (operation === 'singers.list' && only('page') && page(value.page)) return { operation, page: value.page };
  if ((operation === 'tempo.set' || operation === 'key.set') || (operation === 'tempo.reset' || operation === 'key.reset') || (operation === 'tempo.save' || operation === 'key.save') || (operation === 'tempo.check' || operation === 'key.check')) {
    if (value.generation !== undefined && !id(value.generation)) throw reject();
    const selection = value.generation ? { generation: value.generation as string } : {};
    if (((operation === 'tempo.reset' || operation === 'key.reset') || (operation === 'tempo.check' || operation === 'key.check')) && only('generation')) return { operation, ...selection };
    if ((operation === 'tempo.save' || operation === 'key.save') && only('generation', 'scope') && (value.scope === 'track' || value.scope === 'singer'))
      return { operation, scope: value.scope, ...selection };
    if ((operation === 'tempo.set' || operation === 'key.set') && only('generation', 'value')) {
      const { min, max, step } = TRACK_ADJUSTMENT_LIMITS[operation === 'key.set' ? 'key' : 'tempo'];
      if (typeof value.value === 'number' && Number.isInteger(value.value) && value.value >= min && value.value <= max && (value.value - min) % step === 0)
        return { operation, value: value.value, ...selection };
      throw new ControlError('invalid-request', operation === 'key.set' ? 'Choose a whole semitone from -6 to 6.' : 'Choose a whole percentage from 75 to 125.');
    }
    throw reject();
  }
  if (operation !== 'playback.play' && operation !== 'playback.seek' && operation !== 'shortcuts.set' && operation !== 'shortcuts.reset' &&
    operation !== 'reports.list' && operation !== 'reports.tracks' && operation !== 'singers.list' && CONTROL_OPERATIONS.some(item => item === operation) && only())
    return { operation } as ControlOperation;
  throw reject();
}
