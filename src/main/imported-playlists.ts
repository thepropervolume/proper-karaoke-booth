import { createHash } from 'node:crypto';
import { posix, win32 } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { IMPORTED_OTHER_ID, type ImportedPlaylistsSnapshot } from '../domain/collections';

export function ensureImportedPlaylists(db: DatabaseSync): void {
  db.exec(`CREATE TABLE IF NOT EXISTS imported_playlists (id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS imported_playlist_items (version_id TEXT PRIMARY KEY NOT NULL, playlist_id TEXT NOT NULL);`);
  db.prepare('INSERT OR IGNORE INTO imported_playlists (id, name) VALUES (?, ?)').run(IMPORTED_OTHER_ID, 'Other');
}

function pathFlavor(path: string) {
  return /^[A-Za-z]:[\\/]|^\\\\/.test(path) ? win32 : posix;
}

function directoryKey(directory: string): string {
  const flavor = pathFlavor(directory);
  const normalized = flavor.resolve(directory);
  return flavor === win32 ? normalized.normalize('NFC').toLowerCase() : normalized;
}

export function importedDirectoryId(directory: string): string {
  return 'imported-dir-' + createHash('sha256').update(directoryKey(directory)).digest('hex');
}

/** The group identity uses the selected root. Only its last component is used as a title. */
export function addImportedPlaylistItem(db: DatabaseSync, id: string, directory?: string): void {
  let playlistId = IMPORTED_OTHER_ID;
  if (directory && pathFlavor(directory).isAbsolute(directory)) {
    const flavor = pathFlavor(directory);
    playlistId = importedDirectoryId(directory);
    const name = flavor.basename(directory).trim().slice(0, 100) || 'Filesystem root';
    // Preserve the user's name when importing more tracks into the same folder.
    db.prepare('INSERT OR IGNORE INTO imported_playlists (id, name) VALUES (?, ?)').run(playlistId, name);
  }
  db.prepare('INSERT OR IGNORE INTO imported_playlist_items (version_id, playlist_id) VALUES (?, ?)').run(id, playlistId);
}

export function importedPlaylistsSnapshot(db: DatabaseSync): ImportedPlaylistsSnapshot {
  return {
    playlists: db.prepare('SELECT id, name FROM imported_playlists ORDER BY rowid').all() as ImportedPlaylistsSnapshot['playlists'],
    items: db.prepare('SELECT playlist_id AS playlistId, version_id AS versionId FROM imported_playlist_items ORDER BY rowid').all() as ImportedPlaylistsSnapshot['items'],
  };
}

/** Profiles before version 10 did not retain picker roots. Shared saved parents
 * are the available grouping signal. Unknown and singleton paths go to Other. */
export function backfillImportedPlaylists(db: DatabaseSync): void {
  const row = db.prepare('SELECT value FROM show_state WHERE id = 1').get() as { value: string } | undefined;
  if (!row) return;
  const state = JSON.parse(row.value) as { versions?: unknown[] } | null;
  if (!Array.isArray(state?.versions)) return;
  const imported = new Set(state.versions.flatMap(version => {
    if (!version || typeof version !== 'object') return [];
    const item = version as Record<string, unknown>;
    return typeof item.id === 'string' && !item.source && !item.removedFromLibrary ? [item.id] : [];
  }));
  const paths = db.prepare(`SELECT m.id, COALESCE(o.source_path, m.path) AS path
    FROM media m LEFT JOIN library_media_origins o ON o.version_id = m.id`).all() as { id: string; path: string }[];
  const candidates = paths.filter(item => imported.has(item.id)).map(item => {
    const flavor = pathFlavor(item.path);
    const directory = flavor.isAbsolute(item.path) ? flavor.dirname(item.path) : undefined;
    // Older managed lyric conversions cannot describe their original directory.
    const managed = directory && flavor.basename(item.path) === 'track.mp4' &&
      flavor.basename(directory).startsWith('track-') && flavor.basename(flavor.dirname(directory)) === 'cdg-library';
    return { id: item.id, directory: managed ? undefined : directory };
  });
  const counts = new Map<string, number>();
  for (const { directory } of candidates) if (directory) {
    const key = directoryKey(directory);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  for (const { id, directory } of candidates)
    addImportedPlaylistItem(db, id, directory && (counts.get(directoryKey(directory)) ?? 0) > 1 ? directory : undefined);
}
