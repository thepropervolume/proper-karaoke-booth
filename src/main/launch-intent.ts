import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export type LaunchIntent = 'settings' | 'keybindings';

export function sessionSavePath(path: string): string {
  return path.replace(/(?:\.json)?\.pbj$/i, '').replace(/\.json$/i, '') + '.json.pbj';
}

export function sessionLaunchFile(argument: string, directory: string): string | undefined {
  if (!argument || argument.startsWith('-')) return;
  try {
    const path = /^file:/i.test(argument) ? fileURLToPath(argument) : argument;
    if (/\.pbj$/i.test(path)) return resolve(directory, path);
  } catch { /* Ignore invalid file URLs. */ }
}

/** Exact CLI switches only; arguments after -- are positional. A request for
 * Keyboard Shortcuts is more specific than opening the general preferences. */
export function parseLaunchIntent(argv: readonly string[]): LaunchIntent | null {
  let intent: LaunchIntent | null = null;
  for (const argument of argv) {
    if (argument === '--') break;
    if (argument === '--keybindings') intent = 'keybindings';
    else if (argument === '--settings' && intent === null) intent = 'settings';
  }
  return intent;
}
