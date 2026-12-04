import type { DatabaseSync } from 'node:sqlite';

/** Keep first playlist additions even when the track is removed from the list. */
export function ensurePlaylistActivity(db: DatabaseSync): void {
  db.exec(`CREATE TABLE IF NOT EXISTS playlist_activity (version_id TEXT PRIMARY KEY NOT NULL);
    CREATE TRIGGER IF NOT EXISTS remember_playlist_addition AFTER INSERT ON playlist_items
    BEGIN
      INSERT OR IGNORE INTO playlist_activity (version_id) VALUES (NEW.version_id);
    END;
    INSERT OR IGNORE INTO playlist_activity (version_id) SELECT DISTINCT version_id FROM playlist_items;`);
}
