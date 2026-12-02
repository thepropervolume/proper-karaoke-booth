import { canonicalShortcut, DEFAULT_SHORTCUTS, type ShortcutAction } from '../domain/shortcuts';
import { ControlError } from './protocol';

export const CONTROL_READ_OPERATIONS = [
  'playback.status', 'cache.status', 'providers.status', 'reports.list', 'reports.tracks', 'update.status',
] as const;
export const CONTROL_DESKTOP_OPERATIONS = ['shortcuts.set', 'shortcuts.reset', 'update.check', 'update.download'] as const;
export const CONTROL_PLAYBACK_OPERATIONS = ['playback.play', 'playback.pause', 'playback.stop', 'playback.skip', 'playback.restart', 'playback.seek'] as const;
export const CONTROL_OPERATIONS = [...CONTROL_READ_OPERATIONS, ...CONTROL_DESKTOP_OPERATIONS, ...CONTROL_PLAYBACK_OPERATIONS];

type EmptyOperation = typeof CONTROL_OPERATIONS[number] extends infer Operation
  ? Exclude<Operation, 'playback.play' | 'playback.seek' | 'shortcuts.set' | 'shortcuts.reset' | 'reports.list' | 'reports.tracks'> : never;
export type ControlOperation =
  | { operation: EmptyOperation }
  | { operation: 'playback.play'; versionId?: string }
  | { operation: 'playback.seek'; position: number }
  | { operation: 'shortcuts.set'; action: ShortcutAction; bindings: string[] }
  | { operation: 'shortcuts.reset'; action: ShortcutAction }
  | { operation: 'reports.list'; period: 'all' | '30' | '90'; page: number }
  | { operation: 'reports.tracks'; reportId: string; page: number };

const id = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_.:-]{1,128}$/.test(value);
const page = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 1_000_000;
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const shortcut = (value: unknown): value is ShortcutAction => typeof value === 'string' && Object.hasOwn(DEFAULT_SHORTCUTS, value);

export function parseControlOperation(value: unknown): ControlOperation {
  const reject = () => new ControlError('invalid-request', 'Invalid operation arguments. Check the command help and try again.');
  if (!record(value)) throw reject();
  const { operation } = value;
  const only = (...fields: string[]) => Object.keys(value).every(key => key === 'operation' || fields.includes(key));
  if (operation === 'playback.play' && only('versionId') && (value.versionId === undefined || id(value.versionId)))
    return { operation, ...(value.versionId === undefined ? {} : { versionId: value.versionId }) };
  if (operation === 'playback.seek' && only('position') && typeof value.position === 'number' && Number.isFinite(value.position) && value.position >= 0)
    return { operation, position: value.position };
  if (operation === 'shortcuts.reset' && only('action') && shortcut(value.action)) return { operation, action: value.action };
  if (operation === 'shortcuts.set' && only('action', 'bindings') && shortcut(value.action) && Array.isArray(value.bindings) && value.bindings.length <= 16) {
    try { return { operation, action: value.action, bindings: value.bindings.map(canonicalShortcut) }; }
    catch { throw new ControlError('invalid-request', 'Use a shortcut such as Control+KeyK, F8 or Space.'); }
  }
  if (operation === 'reports.list' && only('period', 'page') && (value.period === 'all' || value.period === '30' || value.period === '90') && page(value.page))
    return { operation, period: value.period, page: value.page };
  if (operation === 'reports.tracks' && only('reportId', 'page') && typeof value.reportId === 'string' && /^[a-f0-9-]{36}$/.test(value.reportId) && page(value.page))
    return { operation, reportId: value.reportId, page: value.page };
  if (operation !== 'playback.play' && operation !== 'playback.seek' && operation !== 'shortcuts.set' && operation !== 'shortcuts.reset' &&
    operation !== 'reports.list' && operation !== 'reports.tracks' && CONTROL_OPERATIONS.some(item => item === operation) && only())
    return { operation } as ControlOperation;
  throw reject();
}

