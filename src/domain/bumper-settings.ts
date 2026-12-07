import builtInTracks from '../../assets/audio/bumpers/tracks.json';

export const DEFAULT_BUMPER_TRACK = builtInTracks[0].id;
export const RETIRED_BUMPER_TRACKS: ReadonlySet<string> = new Set([
  'builtin-zen', 'builtin-ambient', 'builtin-sunset', 'builtin-lounge',
]);
