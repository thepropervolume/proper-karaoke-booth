import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { libraryDuration } from '../domain/library-result-fields';

const videoId = /^[A-Za-z0-9_-]{11}$/;

/** Reusable display metadata, separate from show backups and playback authority. */
export class VideoDurationCache {
  private readonly db: DatabaseSync;
  private readonly lookup: StatementSync;
  private readonly upsert: StatementSync;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    try {
      this.db.exec('CREATE TABLE IF NOT EXISTS video_durations (id TEXT PRIMARY KEY NOT NULL, seconds REAL NOT NULL CHECK(seconds > 0 AND seconds <= 86400))');
      this.lookup = this.db.prepare('SELECT seconds FROM video_durations WHERE id = ?');
      this.upsert = this.db.prepare('INSERT INTO video_durations (id, seconds) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET seconds = excluded.seconds WHERE seconds <> excluded.seconds');
    } catch (error) {
      this.db.close();
      throw error;
    }
  }

  duration(id: string): number | undefined {
    if (!videoId.test(id)) return;
    try { return libraryDuration(this.lookup.get(id)?.seconds); }
    catch { return; }
  }

  remember(id: string, duration: number | null | undefined): void {
    const seconds = libraryDuration(duration);
    if (!videoId.test(id) || seconds === undefined) return;
    try { this.upsert.run(id, seconds); }
    catch { /* Catalog metadata is optional and cannot fail the download. */ }
  }

  close(): void { this.db.close(); }
}
