import { existsSync } from 'node:fs';
import { DEFAULT_BUMPER_TRACK } from '../domain/bumper-settings';
import type { BumperTrack } from './bumper-controller';

/** Zen is the only built-in track. Existing custom tracks live in the bumper catalog. */
export function builtInBumperTracks(zenPath: string): BumperTrack[] {
  return existsSync(zenPath) ? [{ id: DEFAULT_BUMPER_TRACK, name: 'Zen', path: zenPath }] : [];
}
