import type { Version } from './index';
import { isManagedLibraryProvider } from './managed-library';

export const KARASTUDIO_RELEASE_URL = 'https://release.thepropervolume.com/studio/';

const lrcHelp = (audio: string) => `LRC timed lyrics paired with ${audio} audio. KaraBooth converts the pair to MP4 for playback.`;

export const LIBRARY_RECORDING_FORMATS = {
  mp4: { label: 'Video/MP4', help: 'MP4 karaoke video.' },
  kit: { label: 'KIT', help: 'Native KaraFun recording. KaraBooth reads the KIT for timed lyrics and audio parts.' },
  tpvkit: { label: 'TPVKIT', help: `A TPV Kit made with KaraStudio. Play timed lyrics and selectable audio stems in KaraBooth. Open KaraStudio downloads at ${KARASTUDIO_RELEASE_URL}` },
  cdg: { label: 'CDG/MP3', help: 'CD+G graphics paired with MP3 audio. KaraBooth plays new imports directly from the original files.' },
  'cdg-zip': { label: 'CDG/MP3', help: 'CD+G graphics and MP3 audio in a ZIP. KaraBooth plays new imports directly from the original file.' },
  'lrc-mp3': { label: 'LRC/MP3', help: lrcHelp('MP3') },
  'lrc-flac': { label: 'LRC/FLAC', help: lrcHelp('FLAC') },
  'lrc-wav': { label: 'LRC/WAV', help: lrcHelp('WAV') },
  'lrc-m4a': { label: 'LRC/M4A', help: lrcHelp('M4A') },
  'lrc-aac': { label: 'LRC/AAC', help: lrcHelp('AAC') },
  'lrc-ogg': { label: 'LRC/OGG', help: lrcHelp('Ogg') },
  'lrc-opus': { label: 'LRC/OPUS', help: lrcHelp('Opus') },
  lrc: { label: 'LRC', help: 'LRC timed lyrics imported with audio. This older import does not identify the audio format.' },
  'lyric-pair': { label: 'Lyric pair', help: 'An audio and lyric pair imported as a karaoke video. The saved import does not identify the lyric file type.' },
  stream: { label: 'Online', help: 'An online provider recording.' },
  unknown: { label: 'Unknown', help: 'KaraBooth has no recognized format information for this recording.' },
} as const;

export type LibraryRecordingFormat = keyof typeof LIBRARY_RECORDING_FORMATS;
export type LocalLrcFormat = Extract<LibraryRecordingFormat, `lrc-${string}`>;
export type LocalLyricPairFormat = 'cdg' | 'cdg-zip' | LocalLrcFormat;

export function isLocalLyricPairFormat(value: unknown): value is LocalLyricPairFormat {
  return value === 'cdg' || value === 'cdg-zip' ||
    typeof value === 'string' && value.startsWith('lrc-') && Object.hasOwn(LIBRARY_RECORDING_FORMATS, value);
}

/** Classify the original recording from its media origin, regardless of any playback cache. */
export function libraryRecordingFormat(version: Pick<Version, 'source' | 'localFormat' | 'localLyricPairFormat'>, savedFilename?: string): LibraryRecordingFormat {
  if (version.source) {
    const { provider } = version.source;
    if (provider === 'karafun') return 'kit';
    // These connectors index MP4 files, regardless of local download state.
    return provider === 'dropbox' || isManagedLibraryProvider(provider) ? 'mp4' : 'stream';
  }
  if (version.localFormat === 'tpvkit') return 'tpvkit';
  if (version.localFormat === 'cdg') return /\.cdg$/i.test(savedFilename ?? '') ? 'cdg' : 'cdg-zip';
  if (isLocalLyricPairFormat(version.localLyricPairFormat)) return version.localLyricPairFormat;
  if (!savedFilename) return 'unknown';
  // Media filenames use the persisted original selection for a converted pair.
  const extension = /\.([a-z0-9]+)$/i.exec(savedFilename)?.[1].toLowerCase();
  if (extension === 'mp4') return 'mp4';
  if (extension === 'cdg') return 'cdg';
  if (extension === 'zip') return 'cdg-zip';
  if (extension === 'lrc') return 'lrc';
  if (extension === 'mp3') return 'lyric-pair';
  if (extension === 'opus') return 'lrc-ogg';
  const lrcFormat = `lrc-${extension}`;
  // These original audio selections were accepted only by the LRC importer.
  if (isLocalLyricPairFormat(lrcFormat)) return lrcFormat;
  return 'unknown';
}
