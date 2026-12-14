import type { ShowState, Singer } from '.';
import { remoteSingerNameKey } from './remote-singer-identity';

const MAX_NAME_LENGTH = 100;

function nameBeforeSuffix(name: string, suffix: string): string {
  // Keep the numeric suffix visible and avoid cutting a UTF-16 surrogate pair.
  return name.trim().slice(0, MAX_NAME_LENGTH - suffix.length).replace(/[\uD800-\uDBFF]$/u, '').trimEnd();
}

export function isNumberedSingerNameFor(name: string, original: string): boolean {
  const suffix = / #\d+$/u.exec(name)?.[0];
  return !!suffix && remoteSingerNameKey(name.slice(0, -suffix.length)) === remoteSingerNameKey(nameBeforeSuffix(original, suffix));
}

function suffixedName(name: string, taken: ReadonlySet<string>, next: Map<string, number>): string {
  const base = name.trim();
  const baseKey = remoteSingerNameKey(base);
  let number = next.get(baseKey) ?? 2;
  let candidate: string;
  do {
    const suffix = ` #${number++}`;
    candidate = nameBeforeSuffix(base, suffix) + suffix;
  } while (taken.has(remoteSingerNameKey(candidate)));
  next.set(baseKey, number);
  return candidate;
}

/** Replaced remote seats are hidden. Their historical names do not reserve the active seat. */
export function availableSingerName(name: string, singers: readonly Singer[], ownId?: string): string {
  const requested = name.trim();
  const used = new Set(singers.filter(singer => singer.id !== ownId && !singer.remoteReplaced)
    .map(singer => remoteSingerNameKey(singer.name)));
  return used.has(remoteSingerNameKey(requested)) ? suffixedName(requested, used, new Map()) : requested;
}

/** Saved singers keep their registration order, including retired singers. */
export function disambiguateSingerNames(state: ShowState): void {
  const names = new Map<string, string>();
  // Reserve literal suffixes before picking any new names, even for later records.
  const reserved = new Set(state.singers.filter(singer => !singer.remoteReplaced).map(singer => remoteSingerNameKey(singer.name)));
  const next = new Map<string, number>();
  let changed = false;
  for (const singer of state.singers) {
    if (singer.remoteReplaced) continue;
    const key = remoteSingerNameKey(singer.name);
    const first = names.get(key);
    if (first === undefined) names.set(key, singer.name);
    else {
      singer.name = suffixedName(first, reserved, next);
      reserved.add(remoteSingerNameKey(singer.name));
      changed = true;
    }
  }
  if (changed) state.revision++;
}
