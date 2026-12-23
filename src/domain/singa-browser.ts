import type { Command, ShowState, Version } from './index';
import { isSingaSource, type SingaSource } from './streaming-source';

export type SingaTurnOutcome = 'complete' | 'skip' | 'return';
export type SingaResult = { ok: boolean; error?: string };
export type SingaBridge = {
  finish(input: { generationId: string; outcome: SingaTurnOutcome }): Promise<SingaResult>;
};

export function singaRecording(state: ShowState, requestId: string | null | undefined): (Version & {source: SingaSource}) | undefined {
  const request = state.requests.find(item => item.id === requestId);
  const version = state.versions.find(item => item.id === request?.versionId && !item.removedFromLibrary);
  return version && isSingaSource(version.source) ? { ...version, source: version.source } : undefined;
}

/** Previous releases may have an interrupted browser turn. Only explicit
 * local recovery can finish that active performance. No new ones can start. */
export function singaTransportError(state: ShowState, command: Command): string | null {
  const current = singaRecording(state, state.playback?.requestId);
  if (current && ['start', 'playNow', 'pause', 'resume', 'stop', 'skip', 'complete'].includes(command.type))
    return 'Stop playback in the browser and use the interrupted Singa turn controls to finish or return it.';
  const startingSinga = command.type === 'start' && !!singaRecording(state, state.stagedRequestId) ||
    command.type === 'playNow' && isSingaSource(state.versions.find(item => item.id === command.versionId)?.source);
  return startingSinga ? 'Singa browser turns have been retired. Choose another song.' : null;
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
