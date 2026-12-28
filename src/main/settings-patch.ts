import { DEFAULT_SETTINGS, parseSettings, type Settings } from '../domain/settings';

/** Merge only supplied fields against the latest authority value. Call this
 * inside SettingsUpdateQueue, before applying output or other side effects. */
export function applySettingsPatch(current: Settings, value: unknown): Settings {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(value))) throw new Error('Settings must be a JSON object.');
  const patch = value as Record<string, unknown>;
  const unknown = Object.keys(patch).filter(key => !Object.hasOwn(DEFAULT_SETTINGS, key));
  if (unknown.length) throw new Error(`Unknown settings: ${unknown.join(', ')}`);
  // An intentional handle edit selects the next room code too. Leave an
  // explicitly supplied code to its caller; the active room is unchanged.
  const naming = Object.hasOwn(patch, 'hostHandle') && patch.hostHandle !== current.hostHandle &&
    !Object.hasOwn(patch, 'liveQueueRoomCode') ? { liveQueueRoomCode: patch.hostHandle } : {};
  return parseSettings({ ...current, ...patch, ...naming });
}
