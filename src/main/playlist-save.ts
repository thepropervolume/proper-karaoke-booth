import { randomUUID } from 'node:crypto';
import { applyCommand, visibleVersions, type ShowState, type Version } from '../domain';
import { PLAYLIST_SAVE_LIMIT, validPlaylistTarget } from '../domain/playlist-save';
import { sourceIsVisible } from '../domain/source-visibility';
import { recordingKeyFor } from '../domain/song-rating';
import type { Settings } from '../domain/settings';

/** Resolve IDs and current provider receipts in main. Never trust renderer-supplied song metadata. */
export function planPlaylistSave(input: unknown, state: ShowState, settings: Settings, discover: (selection: unknown) => Version) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Choose a playlist and songs.');
  const { target, tracks } = input as Record<string, unknown>;
  if (Object.keys(input).length !== 2 || !validPlaylistTarget(target) ||
      !Array.isArray(tracks) || tracks.length < 1 || tracks.length > PLAYLIST_SAVE_LIMIT)
    throw new Error('Choose an available playlist and up to 1,000 songs.');
  const known = new Map(state.versions.map(v => [v.id, v]));
  const identities = new Map<string, Version | null>();
  const requested = new Map<string, Version>();
  const added: Version[] = [];
  if (tracks.some(value => typeof value !== 'string')) {
    for (const version of state.versions) {
      const key = recordingKeyFor(version.source);
      if (key) identities.set(key, identities.has(key) ? null : version);
    }
  }
  for (const track of tracks) {
    if (typeof track === 'string') {
      const version = known.get(track);
      if (!version) throw new Error('The library changed. Choose the songs again.');
      requested.set(version.id, version);
    } else {
      const found = discover(track);
      const key = recordingKeyFor(found.source);
      if (!key || !sourceIsVisible(found, settings.sourceVisibility)) throw new Error('Choose an available recording.');
      const existing = identities.get(key);
      if (existing === null) throw new Error('Search again and choose an exact library recording.');
      if (!existing) {
        identities.set(key, found);
        added.push(found);
      }
      const version = existing ?? found;
      requested.set(version.id, version);
    }
  }
  let next = state;
  if (added.length) {
    const result = applyCommand(state, { commandId: randomUUID(), showId: state.showId, hostEpoch: state.hostEpoch,
      actor: { role: 'host', id: 'host' }, expectedRevision: state.revision,
      command: { type: 'addVersions', versions: added } }, settings);
    if (!result.outcome.ok) throw new Error(result.outcome.message);
    next = result.state;
  }
  const available = new Set(visibleVersions(next, settings).filter(v => sourceIsVisible(v, settings.sourceVisibility)).map(v => v.id));
  for (const id of requested.keys()) if (!available.has(id)) throw new Error('One or more songs are unavailable under the current settings.');
  return { next, target, versions: [...requested.values()] };
}
