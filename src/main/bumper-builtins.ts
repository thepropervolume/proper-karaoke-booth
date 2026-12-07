import { existsSync } from 'node:fs';
import { join } from 'node:path';
import builtInTracks from '../../assets/audio/bumpers/tracks.json';
import type { BumperTrack } from './bumper-controller';

export function builtInBumperTracks(directory: string): BumperTrack[] {
  return builtInTracks.map(({ id, name, file }) => ({ id, name, path: join(directory, file) }))
    .filter(track => existsSync(track.path));
}
