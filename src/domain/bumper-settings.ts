import builtInTracks from '../../assets/audio/bumpers/tracks.json';

export type BumperAudioSettings = {
  bumperVolume: number;
  bumperMuted: boolean;
};

export function effectiveBumperVolume(settings: BumperAudioSettings): number {
  return settings.bumperMuted ? 0 : settings.bumperVolume;
}

export const DEFAULT_BUMPER_TRACK = builtInTracks[0].id;
export const RETIRED_BUMPER_TRACKS: ReadonlySet<string> = new Set([
  'builtin-zen', 'builtin-ambient', 'builtin-sunset', 'builtin-lounge',
]);
