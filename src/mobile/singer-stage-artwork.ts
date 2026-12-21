import type { GuestNowPlaying } from '../domain/guest-stage';

/** Only a public, validated YouTube recording can supply an external thumbnail.
 * Never use host-provided URLs, private paths or paid-provider media links. */
export function playingArtworkUrl(playing: GuestNowPlaying): string | undefined {
  if (playing.source !== 'youtube' && playing.source !== 'karaokenerds') return;
  const match = /^youtube:([A-Za-z0-9_-]{11})$/.exec(playing.recordingId ?? '');
  return match ? 'https://i.ytimg.com/vi/' + match[1] + '/hqdefault.jpg' : undefined;
}

