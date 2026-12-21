import type { Command, ShowState, Version } from './index';
import { isSingaSource, normalizeSingaSongUrl, type SingaSource } from './streaming-source';

export const SINGA_CATALOG_URL = 'https://singa.com/songs/';
export type SingaSongInput = { songUrl: string; title: string; artist: string };
export type SingaTurnOutcome = 'complete' | 'skip' | 'return';
export type SingaResult = { ok: boolean; error?: string; versionId?: string };
export type SingaBridge = {
  openCatalog(): Promise<void>;
  addSong(input: SingaSongInput): Promise<SingaResult>;
  start(requestId: string): Promise<SingaResult>;
  openActive(generationId: string): Promise<SingaResult>;
  finish(input: { generationId: string; outcome: SingaTurnOutcome }): Promise<SingaResult>;
};

export function parseSingaSongInput(value: unknown): SingaSongInput | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  if (Object.keys(input).length !== 3 || !Object.keys(input).every(key => ['songUrl', 'title', 'artist'].includes(key))) return null;
  const songUrl = normalizeSingaSongUrl(input.songUrl);
  const text = (value: unknown) => typeof value === 'string' && value.trim().length > 0 && value.trim().length <= 200 && !/[\x00-\x1f\x7f]/u.test(value) ? value.trim() : null;
  const title = text(input.title), artist = text(input.artist);
  return songUrl && title && artist ? { songUrl, title, artist } : null;
}

export function singaRecording(state: ShowState, requestId: string | null | undefined): (Version & {source: SingaSource}) | undefined {
  const request = state.requests.find(item => item.id === requestId);
  const version = state.versions.find(item => item.id === request?.versionId && !item.removedFromLibrary);
  return version && isSingaSource(version.source) ? { ...version, source: version.source } : undefined;
}

/** Only the local, explicit browser-turn actions can begin or finish a Singa turn. */
export function singaTransportError(state: ShowState, command: Command): string | null {
  const current = singaRecording(state, state.playback?.requestId);
  if (current && ['start', 'playNow', 'pause', 'resume', 'stop', 'skip', 'complete'].includes(command.type))
    return 'Manage this Singa performance in its browser and use the Singa turn controls to finish or return it.';
  const startingSinga = command.type === 'start' && !!singaRecording(state, state.stagedRequestId) ||
    command.type === 'playNow' && isSingaSource(state.versions.find(item => item.id === command.versionId)?.source);
  return startingSinga ? 'Start the Singa turn from the local host controls when the singer is ready.' : null;
}

export function singaFinishCommand(state: ShowState, input: unknown): Command | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const { generationId, outcome } = input as Record<string, unknown>;
  if (typeof generationId !== 'string' || state.playback?.generationId !== generationId || !singaRecording(state, state.playback.requestId)) return null;
  if (outcome === 'complete') return { type: 'complete', generationId };
  if (outcome === 'skip') return { type: 'skip', generationId, confirmed: true };
  if (outcome === 'return') return { type: 'stop' };
  return null;
}
