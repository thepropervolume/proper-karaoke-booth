import { MAX_QUEUE_PERFORMERS, validAdditionalSingers } from '../domain/performers';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { KJ_PICKS_ID, type CollectionsAction, type CollectionsSnapshot, type HistoryEntry, type Playlist, type PlaylistItem } from '../domain/collections';
import { MAX_PLAYLIST_ENTRIES, type PlaylistDestination } from '../domain/playlist-transfer';
import { ensureImportedPlaylists, importedPlaylistsSnapshot } from './imported-playlists';
import { ensurePerformanceSingers } from './schema-migrations';
import { ensurePlaylistActivity } from './playlist-activity';
import type { LocalPlaylistTarget } from '../domain/playlist-save';

export { KJ_PICKS_ID };
function validString(value: unknown, maximum = 500): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= maximum;
}

/** Uses the same SQLite connection as the authoritative show store. */
export class Collections {
  constructor(private readonly db: DatabaseSync, private readonly assertWritable: () => void = () => {}) {
    db.exec(`CREATE TABLE IF NOT EXISTS playlists (id TEXT PRIMARY KEY, name TEXT NOT NULL, singer_id TEXT);
      CREATE TABLE IF NOT EXISTS playlist_items (playlist_id TEXT NOT NULL, version_id TEXT NOT NULL, PRIMARY KEY (playlist_id, version_id));
      CREATE TABLE IF NOT EXISTS performance_history (generation_id TEXT PRIMARY KEY, singer_id TEXT, singer TEXT NOT NULL, version_id TEXT NOT NULL, title TEXT NOT NULL, artist TEXT NOT NULL, outcome TEXT NOT NULL, performed_at TEXT NOT NULL);`);
    db.prepare('INSERT OR IGNORE INTO playlists (id, name, singer_id) VALUES (?, ?, NULL)').run(KJ_PICKS_ID, 'KJ Picks');
    ensureImportedPlaylists(db);
    ensurePlaylistActivity(db);
    ensurePerformanceSingers(db);
  }

  /** Call only within the same transaction that persists successful show completion. */
  record(entry: HistoryEntry): void {
    this.assertWritable();
    const partners = entry.singerIds?.slice(1) ?? [];
    if (entry.singerIds && (!validAdditionalSingers(partners, (id): id is string => validString(id)) ||
        entry.singerIds[0] !== (entry.singerId ?? undefined) || partners.includes(entry.singerId!)))
      throw new Error('Invalid performance singers.');
    if (!validString(entry.generationId) || entry.singerId !== null && !validString(entry.singerId) ||
        typeof entry.singer !== 'string' || (entry.singerId === null ? entry.singer !== '' : !validString(entry.singer, MAX_QUEUE_PERFORMERS * 103)) ||
        !validString(entry.versionId) || !validString(entry.title) || typeof entry.artist !== 'string' || !validString(entry.at) || !['completed', 'skipped'].includes(entry.outcome)) throw new Error('Invalid performance history.');
    const result = this.db.prepare('INSERT OR IGNORE INTO performance_history (generation_id, singer_id, singer, version_id, title, artist, outcome, performed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(entry.generationId, entry.singerId, entry.singer, entry.versionId, entry.title, entry.artist, entry.outcome, entry.at);
    if (result.changes && partners.length) {
      const insert = this.db.prepare('INSERT INTO performance_singers (generation_id, singer_id) VALUES (?, ?)');
      for (const id of partners) insert.run(entry.generationId, id);
    }
  }

  /** Remove only this owner and performer; keep other singers' shared turns. */
  deleteSinger(singerId: string, singers: readonly { id: string; name: string }[]): void {
    this.assertWritable();
    this.db.prepare('DELETE FROM playlist_items WHERE playlist_id IN (SELECT id FROM playlists WHERE singer_id = ?)').run(singerId);
    this.db.prepare('DELETE FROM playlists WHERE singer_id = ?').run(singerId);
    const turns = this.db.prepare(`SELECT generation_id AS generation, singer_id AS primarySinger FROM performance_history
      WHERE singer_id = ? OR generation_id IN (SELECT generation_id FROM performance_singers WHERE singer_id = ?)`)
      .all(singerId, singerId) as { generation: string; primarySinger: string | null }[];
    this.db.prepare('DELETE FROM performance_singers WHERE singer_id = ?').run(singerId);
    const partners = this.db.prepare('SELECT singer_id AS id FROM performance_singers WHERE generation_id = ? ORDER BY rowid');
    const remove = this.db.prepare('DELETE FROM performance_history WHERE generation_id = ?');
    const removePartner = this.db.prepare('DELETE FROM performance_singers WHERE generation_id = ? AND singer_id = ?');
    const update = this.db.prepare('UPDATE performance_history SET singer_id = ?, singer = ? WHERE generation_id = ?');
    const names = new Map(singers.map(singer => [singer.id, singer.name]));
    for (const { generation, primarySinger } of turns) {
      const remaining = (partners.all(generation) as { id: string }[]).map(({ id }) => id);
      if (primarySinger && primarySinger !== singerId) remaining.unshift(primarySinger);
      if (!remaining.length) { remove.run(generation); continue; }
      removePartner.run(generation, remaining[0]);
      update.run(remaining[0], remaining.map(id => names.get(id) ?? 'Singer').join(' & '), generation);
    }
  }

  snapshot(): CollectionsSnapshot {
    const playlists = this.db.prepare('SELECT id, name, singer_id AS singerId FROM playlists ORDER BY rowid').all() as unknown as Playlist[];
    const items = this.db.prepare('SELECT playlist_id AS playlistId, version_id AS versionId FROM playlist_items ORDER BY rowid').all() as unknown as PlaylistItem[];
    const history = this.db.prepare('SELECT generation_id AS generationId, singer_id AS singerId, singer, version_id AS versionId, title, artist, outcome, performed_at AS at FROM performance_history ORDER BY rowid DESC').all() as unknown as HistoryEntry[];
    const partners = new Map<string, string[]>();
    for (const row of this.db.prepare('SELECT generation_id AS generationId, singer_id AS singerId FROM performance_singers ORDER BY rowid').all() as { generationId: string; singerId: string }[]) {
      const ids = partners.get(row.generationId) ?? [];
      ids.push(row.singerId);
      partners.set(row.generationId, ids);
    }
    for (const entry of history) {
      const ids = partners.get(entry.generationId);
      if (entry.singerId && ids) entry.singerIds = [entry.singerId, ...ids];
    }
    const activity = this.db.prepare('SELECT version_id AS versionId FROM playlist_activity').all() as { versionId: string }[];
    return { playlists: playlists.map(p => ({ ...p })), items: items.map(i => ({ ...i })), history: history.map(h => ({ ...h })),
      imported: importedPlaylistsSnapshot(this.db), everPlaylistedVersionIds: activity.map(row => row.versionId) };
  }

  containsRecording(versionId: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM playlist_items WHERE version_id = ? LIMIT 1').get(versionId);
  }

  playlistForTransfer(id: string): { name: string; versionIds: string[] } | null {
    const playlist = this.db.prepare('SELECT name FROM playlists WHERE id = ?').get(id) as { name: string } | undefined;
    if (!playlist) return null;
    const items = this.db.prepare('SELECT version_id AS versionId FROM playlist_items WHERE playlist_id = ? ORDER BY rowid').all(id) as { versionId: string }[];
    return { name: playlist.name, versionIds: items.map(item => item.versionId) };
  }

  /** Call within Store's write transaction so a whole imported list can roll back. */
  importMatches(destination: PlaylistDestination, versionIds: readonly string[], singers: readonly { id: string }[],
    versions: readonly { id: string }[]): { playlistId: string; added: number } {
    this.assertWritable();
    const allowed = new Set(versions.map(version => version.id));
    if (versionIds.length > MAX_PLAYLIST_ENTRIES || new Set(versionIds).size !== versionIds.length ||
        versionIds.some(id => !validString(id) || !allowed.has(id))) throw new Error('The available songs changed. Preview the playlist again.');
    const playlistId = destination.kind === 'kj' ? KJ_PICKS_ID : randomUUID();
    if (destination.kind === 'singer') this.mutate({ type: 'create', id: playlistId, name: destination.name, singerId: destination.singerId }, singers, versions);
    const add = this.db.prepare('INSERT OR IGNORE INTO playlist_items (playlist_id, version_id) VALUES (?, ?)');
    let added = 0;
    for (const versionId of versionIds) added += Number(add.run(playlistId, versionId).changes);
    return { playlistId, added };
  }

  /** Called inside the same Store transaction as any discovered recordings. */
  saveSelection(target: LocalPlaylistTarget, versionIds: readonly string[],
    singers: readonly { id: string; archived?: boolean }[], versions: readonly { id: string; source?: unknown; removedFromLibrary?: true }[]) {
    this.assertWritable();
    const active = new Set(singers.filter(s => !s.archived).map(s => s.id));
    const available = new Map(versions.filter(v => !v.removedFromLibrary).map(v => [v.id, v]));
    if (!versionIds.length || versionIds.length > MAX_PLAYLIST_ENTRIES || versionIds.some(id => !available.has(id)))
      throw new Error('Select available library songs.');
    if (target.kind === 'imported') {
      if (!this.db.prepare('SELECT 1 FROM imported_playlists WHERE id = ?').get(target.id))
        throw new Error('Imported playlist not found.');
      const move = this.db.prepare('UPDATE imported_playlist_items SET playlist_id = ? WHERE version_id = ?');
      for (const id of versionIds) {
        if (available.get(id)?.source || !move.run(target.id, id).changes)
          throw new Error('Only imported filesystem songs can move to an imported playlist.');
      }
      return;
    }
    let destination: string;
    if (target.kind === 'playlist') {
      const row = this.db.prepare('SELECT singer_id FROM playlists WHERE id = ?').get(target.id);
      if (!row || (row.singer_id !== null && !active.has(String(row.singer_id)))) throw new Error('Playlist no longer available.');
      destination = target.id;
    } else if (target.kind === 'new' || target.kind === 'favorites') {
      if (target.singerId !== null && !active.has(target.singerId)) throw new Error('Choose an active singer.');
      const name = target.kind === 'new' ? target.name.trim() : 'Favorites';
      const found = this.db.prepare('SELECT id FROM playlists WHERE singer_id IS ? AND name = ? COLLATE NOCASE ORDER BY rowid LIMIT 1')
        .get(target.singerId, name);
      if (found && target.kind === 'new') throw new Error('Choose a different playlist name.');
      destination = found ? String(found.id) : randomUUID();
      if (!found) this.db.prepare('INSERT INTO playlists (id, name, singer_id) VALUES (?, ?, ?)').run(destination, name, target.singerId);
    } else throw new Error('Choose an available playlist.');
    const add = this.db.prepare('INSERT OR IGNORE INTO playlist_items (playlist_id, version_id) VALUES (?, ?)');
    for (const versionId of versionIds) add.run(destination, versionId);
  }

  /** IDs must resolve in the current show; no arbitrary paths or personal data cross this boundary. */
  mutate(input: unknown, singers: readonly { id: string }[], versions: readonly { id: string; source?: unknown }[]): void {
    this.assertWritable();
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid playlist action.');
    const value = input as Record<string, unknown>;
    if (value.type === 'create-imported') {
      if (typeof value.id !== 'string' || !/^imported-custom-[a-f0-9-]{36}$/i.test(value.id) || !validString(value.name, 100))
        throw new Error('Choose a name for the imported playlist.');
      this.db.prepare('INSERT INTO imported_playlists (id, name) VALUES (?, ?)').run(value.id, value.name.trim());
      return;
    }
    if (value.type === 'rename-imported' || value.type === 'move-imported') {
      if (!validString(value.playlistId) || !this.db.prepare('SELECT 1 FROM imported_playlists WHERE id = ?').get(value.playlistId))
        throw new Error('Imported playlist not found.');
      if (value.type === 'rename-imported') {
        if (!validString(value.name, 100)) throw new Error('Choose a name for the imported playlist.');
        this.db.prepare('UPDATE imported_playlists SET name = ? WHERE id = ?').run(value.name.trim(), value.playlistId);
      } else {
        if (!validString(value.versionId) || !versions.some(version => version.id === value.versionId && !version.source) ||
            !this.db.prepare('UPDATE imported_playlist_items SET playlist_id = ? WHERE version_id = ?').run(value.playlistId, value.versionId).changes)
          throw new Error('Imported song not found.');
      }
      return;
    }
    if (value.type === 'create') {
      if (!validString(value.id) || value.id === KJ_PICKS_ID || !validString(value.name, 100) || !validString(value.singerId) || !singers.some(s => s.id === value.singerId)) throw new Error('Choose a singer and a playlist name.');
      this.db.prepare('INSERT INTO playlists (id, name, singer_id) VALUES (?, ?, ?)').run(value.id, value.name.trim(), value.singerId);
      return;
    }
    if (value.type === 'add' || value.type === 'remove') {
      if (!validString(value.playlistId) || !validString(value.versionId) || !this.db.prepare('SELECT 1 FROM playlists WHERE id = ?').get(value.playlistId)) throw new Error('Playlist not found.');
      if (value.type === 'add') {
        if (!versions.some(v => v.id === value.versionId)) throw new Error('Song not found.');
        this.db.prepare('INSERT OR IGNORE INTO playlist_items (playlist_id, version_id) VALUES (?, ?)').run(value.playlistId, value.versionId);
      } else this.db.prepare('DELETE FROM playlist_items WHERE playlist_id = ? AND version_id = ?').run(value.playlistId, value.versionId);
      return;
    }
    const _: CollectionsAction['type'] | unknown = value.type;
    throw new Error(`Unknown playlist action: ${String(_)}`);
  }
}
