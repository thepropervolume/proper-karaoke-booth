import { DatabaseSync } from 'node:sqlite';
import { normalize } from 'node:path';
import { isMissingSongStatus, type MissingSongRequest, type MissingSongReview, type MissingSongStatus } from '../domain/missing-request';
import { KJ_PICKS_ID, type HistoryEntry } from '../domain/collections';
import type { PlaylistDestination } from '../domain/playlist-transfer';
import type { LocalPlaylistTarget } from '../domain/playlist-save';
import type { ShowState } from '../domain';
import { Collections } from './collections';
import { addImportedPlaylistItem } from './imported-playlists';
import type { DropboxSnapshot } from './dropbox-media';
import { RemoteQueue, type RemoteApplause, type RemotePhoto, type RemoteQueueLocalRecording, type RemoteQueueSettings, type RemoteStageTelemetry } from './remote-queue';
import type { RemoteCatalog } from './remote-catalog';
import { migrateShowSchema } from './schema-migrations';
import { openHostShowDatabase } from './show-upgrade';
import { deleteStoredSingerInbox, pruneStoredSingerInbox } from './remote-singer-inbox';
import { createShowSnapshot } from './show-snapshots';
import { recordQueuedSongs, songSeenBefore } from './song-history';
import { isLocalRecordingKey, validHeartVote, parseRecordingKeys, type LocalRecordingKey, type SongRating } from '../domain/song-rating';

/** The private path never leaves the main process. */
export interface StoredMedia {
  id: string;
  path: string;
  fingerprint: string;
  sourcePath?: string;
  dropbox?: DropboxSnapshot;
}

export function mediaPathKey(path: string): string {
  const key = normalize(path);
  return process.platform === 'win32' || process.platform === 'darwin' ? key.normalize('NFC').toLowerCase() : key;
}

/** One synchronous SQLite transaction commits state and any imported media together. */
export class Store<T> {
  private db: DatabaseSync;
  private authorityFault = false;
  private restoreFrozen = false;
  private remoteQueueOpened = false;
  private remoteQueueDisabled = false;
  private filenames: Readonly<Record<string, string>> | undefined;
  readonly collections: Collections;

  static async openForHost(filename: string): Promise<Store<ShowState>> {
    return new Store<ShowState>(await openHostShowDatabase(filename));
  }

  constructor(filename: string | DatabaseSync) {
    this.db = typeof filename === 'string' ? new DatabaseSync(filename) : filename;
    try {
      if (typeof filename === 'string') migrateShowSchema(this.db);
      this.db.function('tpv_media_path_key', { deterministic: true }, path => typeof path === 'string' ? mediaPathKey(path) : null);
      // WAL keeps reads responsive; FULL asks SQLite to durably commit before
      // we acknowledge a show edit. Media bytes remain separate from this DB.
      this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;');
      // Imports look up every song by its contents, which must not scan a large library.
      if (this.db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'media'").get())
        this.db.exec('CREATE INDEX IF NOT EXISTS media_fingerprint ON media (fingerprint)');
      pruneStoredSingerInbox(this.db);
      this.collections = new Collections(this.db, () => this.assertAuthority());
    } catch (error) { this.db.close(); throw error; }
  }

  load(): T | undefined {
    const row = this.db.prepare('SELECT value FROM show_state WHERE id = 1').get() as { value: string } | undefined;
    return row ? JSON.parse(row.value) as T : undefined;
  }

  /** Caller must keep this Store open until the returned promise settles. */
  backup(destination: string): Promise<void> {
    this.assertAuthority();
    return createShowSnapshot(this.db, destination, { omitModeration: true });
  }

  /** Freeze this retiring Store before taking the rollback snapshot. */
  backupBeforeRestore(destination: string): Promise<void> {
    this.assertAuthority();
    this.restoreFrozen = true;
    return createShowSnapshot(this.db, destination);
  }

  // An imported version without its media row (or a completed turn without
  // its history) is an invalid partial outcome, so these share one transaction.
  save(state: T, media: StoredMedia[] = [], history?: HistoryEntry): void {
    this.writeTransaction(() => this.writeState(state, media, history));
  }

  /** Commit roster, history and guest-access changes together. */
  deleteSinger(this: Store<ShowState>, state: ShowState, singerId: string): void {
    this.writeTransaction(() => {
      this.collections.deleteSinger(singerId, state.singers);
      // Keep admission receipts fenced: replaying an old join must not create a guest.
      this.db.prepare('UPDATE remote_guests SET revoked = 1 WHERE singer_id = ?').run(singerId);
      this.db.prepare('UPDATE remote_sessions SET revoked = 1 WHERE guest_id IN (SELECT id FROM remote_guests WHERE singer_id = ?)').run(singerId);
      this.db.prepare('DELETE FROM remote_missing_song_owners WHERE singer_id = ?').run(singerId);
      deleteStoredSingerInbox(this.db, singerId);
      if (this.db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'remote_singer_identities' AND type = 'table'").get())
        this.db.prepare('DELETE FROM remote_singer_identities WHERE singer_id = ?').run(singerId);
      this.writeState(state);
    });
  }

  saveImportedMedia(state: T, media: (StoredMedia & { importDirectory?: string })[]): void {
    this.writeTransaction(() => {
      this.writeState(state, media);
      for (const item of media) addImportedPlaylistItem(this.db, item.id, item.importDirectory);
    });
  }

  /** Keep historical version IDs while withdrawing their paths from the active library. */
  removeLocalMedia(state: T, selected: readonly { id: string; path: string | undefined }[]): void {
    this.filenames = undefined;
    this.writeTransaction(() => {
      const remove = this.db.prepare('DELETE FROM media WHERE id = ?');
      const removeOrigin = this.db.prepare('DELETE FROM library_media_origins WHERE version_id = ?');
      const removeImported = this.db.prepare('DELETE FROM imported_playlist_items WHERE version_id = ?');
      const removeDropbox = this.db.prepare('DELETE FROM dropbox_media WHERE version_id = ?');
      for (const { id, path } of selected) {
        if (this.media(id)?.path !== path) throw new Error('A source location changed. Select the files again.');
        remove.run(id);
        removeOrigin.run(id);
        removeImported.run(id);
        removeDropbox.run(id);
      }
      this.writeState(state);
    });
  }

  savePlaylistSelection(this: Store<ShowState>, state: ShowState, target: LocalPlaylistTarget, versionIds: readonly string[], additions: boolean) {
    this.writeTransaction(() => {
      if (additions) this.writeState(state);
      this.collections.saveSelection(target, versionIds, state.singers, state.versions);
    });
  }

  saveDiscoveredKjPick(this: Store<ShowState>, state: ShowState, versionId: string): void {
    // The new library entry and its KJ Picks membership must survive together.
    this.writeTransaction(() => {
      this.writeState(state);
      this.collections.mutate({ type: 'add', playlistId: KJ_PICKS_ID, versionId }, state.singers, state.versions);
    });
  }

  private writeState(state: T, media: StoredMedia[] = [], history?: HistoryEntry): void {
    const before = this.load();
    if (media.length) this.filenames = undefined;
    const putMedia = this.db.prepare('INSERT OR REPLACE INTO media (id, path, fingerprint) VALUES (?, ?, ?)');
    for (const item of media) {
      putMedia.run(item.id, item.path, item.fingerprint);
      if (item.sourcePath) this.db.prepare('INSERT OR REPLACE INTO library_media_origins (version_id, source_path) VALUES (?, ?)').run(item.id, item.sourcePath);
      if (item.dropbox) this.db.prepare('INSERT OR REPLACE INTO dropbox_media (version_id, size, mtime_ms) VALUES (?, ?, ?)')
        .run(item.id, item.dropbox.size, item.dropbox.mtimeMs);
    }
    recordQueuedSongs(this.db, before, state);
    this.db.prepare('INSERT INTO show_state (id, value) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET value=excluded.value').run(JSON.stringify(state));
    if (history) this.collections.record(history);
  }

  importPlaylist(destination: PlaylistDestination, versions: readonly string[], singers: readonly { id: string }[],
    allowed: readonly { id: string }[]): { playlistId: string; added: number } {
    return this.writeTransaction(() => this.collections.importMatches(destination, versions, singers, allowed));
  }

  private writeTransaction<R>(write: () => R): R {
    this.assertAuthority();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = write();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      try { this.db.exec('ROLLBACK'); }
      catch {
        // A failed rollback leaves the transaction outcome unknown. In
        // particular, COMMIT may have succeeded before an I/O error surfaced.
        // Never allow the older in-memory state to overwrite that result.
        this.authorityFault = true;
        throw new Error('Show authority needs recovery. Restart the application before making further changes.');
      }
      throw error;
    }
  }

  /** Unknown metadata is treated conservatively as previously seen. */
  songSeenBefore(song: { artist: string; title: string }): boolean {
    this.assertAuthority();
    return songSeenBefore(this.db, song);
  }

  private assertAuthority(): void {
    if (this.authorityFault) throw new Error('Show authority needs recovery. Restart the application before making further changes.');
    if (this.restoreFrozen) throw new Error('The show is restarting to restore a backup.');
  }

  /** Irreversibly block new or existing guest authority in this process; local host writes are unaffected. */
  disableRemoteQueue(): void { this.remoteQueueDisabled = true; }
  private assertRemoteAuthority(): void {
    this.assertAuthority();
    if (this.remoteQueueDisabled) throw new Error('Remote queueing is shutting down.');
  }
  /** Host-only gate used before acquiring a cached remote authority. */
  assertRemoteQueueAvailable(): void { this.assertRemoteAuthority(); }

  /** Same SQLite connection as host writes; creates no network listener. */
  openRemoteQueue(this: Store<ShowState>, settings: () => RemoteQueueSettings,
    installCommitted: (state: ShowState) => void, now: () => number = Date.now, onAuthorityFailure: () => void = () => {},
    onApplause?: RemoteApplause, onPhoto?: RemotePhoto, remoteCatalog?: RemoteCatalog, stageTelemetry?: RemoteStageTelemetry,
    localRecordingFor?: RemoteQueueLocalRecording, cleanupOnly = false): RemoteQueue {
    if (cleanupOnly) this.assertAuthority(); else this.assertRemoteAuthority();
    if (this.remoteQueueOpened) throw new Error('Remote queue authority is already open.');
    const failAuthority = () => {
      this.authorityFault = true;
      // Notify only after the write gate is latched; observers can reenter.
      try {
        const result: unknown = onAuthorityFailure();
        if (result && typeof result === 'object' && 'then' in result) void Promise.resolve(result).catch(() => {});
      } catch {}
    };
    const queue = new RemoteQueue(this.db, settings, state => {
      try {
        const result: unknown = installCommitted(state);
        if (result !== undefined) {
          // An accidentally async callback cannot be awaited after the commit.
          // Consume a later rejection while the authority remains locked down.
          if (result && typeof result === 'object' && 'then' in result) void Promise.resolve(result).catch(() => {});
          throw new Error('Installation must be synchronous.');
        }
      }
      catch {
        // The database has already committed. Never let an older in-memory host
        // state overwrite it; a fresh Store must reload the committed state.
        failAuthority();
        throw new Error('Show authority needs recovery. Restart the application before making further changes.');
      }
    }, now, (cleanup?: boolean) => { if (cleanup) this.assertAuthority(); else this.assertRemoteAuthority(); }, failAuthority, onApplause, onPhoto, remoteCatalog, stageTelemetry, localRecordingFor);
    this.remoteQueueOpened = true;
    return queue;
  }

  /** Host library search receives filenames only, never private directories. */
  mediaFilenames(): Readonly<Record<string, string>> {
    return this.filenames ??= Object.freeze(Object.fromEntries(
      this.libraryMediaLocations().map(row => [row.id, (row.sourcePath ?? row.path).split(/[\\/]/).pop() ?? ''])));
  }

  /** Saved locations for main-process storage checks. */
  mediaLocations(): Pick<StoredMedia, 'id' | 'path'>[] {
    return this.db.prepare('SELECT id, path FROM media').all() as Pick<StoredMedia, 'id' | 'path'>[];
  }

  /** Managed assets can also be selected in the folder they were imported from. */
  libraryMediaLocations(): { id: string; path: string; sourcePath: string | null }[] {
    return this.db.prepare('SELECT m.id, m.path, o.source_path AS sourcePath FROM media m LEFT JOIN library_media_origins o ON o.version_id=m.id').all() as
      { id: string; path: string; sourcePath: string | null }[];
  }
  mediaSourcePath(id: string): string | undefined {
    return (this.db.prepare('SELECT source_path AS path FROM library_media_origins WHERE version_id = ?').get(id) as { path: string } | undefined)?.path;
  }

  mediaReferences(path: string): string[] {
    const normalized = mediaPathKey(path);
    const matches = this.db.prepare(`SELECT id FROM media WHERE tpv_media_path_key(path) = ?
      UNION SELECT version_id AS id FROM library_media_origins WHERE tpv_media_path_key(source_path) = ?`);
    return (matches.all(normalized, normalized) as { id: string }[]).map(row => row.id);
  }

  /** Whether a path already belongs to a Dropbox recording. Reads only Dropbox rows, so imports stay fast in a large library. */
  isDropboxPath(path: string): boolean {
    const normalized = mediaPathKey(path);
    // CROSS JOIN makes SQLite start from the Dropbox rows instead of scanning all media.
    return !!this.db.prepare(`SELECT 1 FROM dropbox_media d CROSS JOIN media m ON m.id = d.version_id
      LEFT JOIN library_media_origins o ON o.version_id = d.version_id
      WHERE tpv_media_path_key(m.path) = ? OR tpv_media_path_key(o.source_path) = ? LIMIT 1`).get(normalized, normalized);
  }

  /** Build a private lookup for portable recording matches without reading stored paths. */
  mediaFingerprints(): Map<string, string> {
    const rows = this.db.prepare('SELECT id, fingerprint FROM media').all() as Pick<StoredMedia, 'id' | 'fingerprint'>[];
    return new Map(rows.map(row => [row.id, row.fingerprint]));
  }

  media(id: string): StoredMedia | undefined {
    const row = this.db.prepare(`SELECT m.id, m.path, m.fingerprint, d.size, d.mtime_ms AS mtimeMs
      FROM media m LEFT JOIN dropbox_media d ON m.id=d.version_id WHERE m.id=?`).get(id) as
      (StoredMedia & { size: number | null; mtimeMs: number | null }) | undefined;
    if (!row) return;
    const { size, mtimeMs, ...media } = row;
    return size === null || mtimeMs === null ? media : { ...media, dropbox: { size, mtimeMs } };
  }

  byFingerprint(fingerprint: string): StoredMedia | undefined {
    if (!fingerprint) return;
    return this.db.prepare('SELECT id, path, fingerprint FROM media WHERE fingerprint = ? LIMIT 1').get(fingerprint) as StoredMedia | undefined;
  }

  /** Bind the original Dropbox row after its first verified, explicit read. */
  bindDropboxFingerprint(expected: StoredMedia, fingerprint: string): boolean {
    this.assertAuthority();
    if (expected.fingerprint || !expected.dropbox || !/^[a-f0-9]{64}$/.test(fingerprint)) return false;
    const result = this.db.prepare(`UPDATE media SET fingerprint=? WHERE id=? AND path=? AND fingerprint=''
      AND EXISTS (SELECT 1 FROM dropbox_media d WHERE d.version_id=media.id AND d.size=? AND d.mtime_ms=?)`)
      .run(fingerprint, expected.id, expected.path, expected.dropbox.size, expected.dropbox.mtimeMs);
    return result.changes === 1;
  }

  /** Content-identical local files share one host-only vote, independent of filenames or metadata. */
  localSongRatings(keys: LocalRecordingKey[]): SongRating[] {
    parseRecordingKeys(keys);
    if (keys.some(key => !isLocalRecordingKey(key))) throw new Error('Choose local library recordings for local ratings.');
    const read = this.db.prepare(`SELECT rating.value AS value FROM media
      LEFT JOIN local_song_ratings rating ON rating.fingerprint = media.fingerprint WHERE media.fingerprint = ? LIMIT 1`);
    return keys.map(recordingKey => {
      const row = read.get(recordingKey.slice(7)) as { value: number | null } | undefined;
      if (!row) throw new Error('Local rating recording is unavailable.');
      return { recordingKey, average: row.value, count: row.value === null ? 0 : 1, ownVote: row.value };
    });
  }

  /** Uses the sole show connection, so normal show backups retain local-only votes. */
  rateLocalSong(recordingKey: LocalRecordingKey, value: number | null): SongRating {
    this.assertAuthority();
    if (!isLocalRecordingKey(recordingKey) || !validHeartVote(value)) throw new Error('Choose a local recording and 1–10 stars, or clear its rating.');
    // Refuse unknown hashes rather than creating arbitrary host-side records.
    this.localSongRatings([recordingKey]);
    const fingerprint = recordingKey.slice(7);
    if (value === null) this.db.prepare('DELETE FROM local_song_ratings WHERE fingerprint = ?').run(fingerprint);
    else this.db.prepare(`INSERT INTO local_song_ratings (fingerprint, value, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(fingerprint) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`).run(fingerprint, value, new Date().toISOString());
    return this.localSongRatings([recordingKey])[0];
  }

  /** Replace only the path of the exact media row the host verified. Never writes the source file. */
  relinkMedia(expected: StoredMedia, replacementPath: string): boolean {
    this.assertAuthority();
    const result = this.db.prepare('UPDATE media SET path = ? WHERE id = ? AND path = ? AND fingerprint = ?')
      .run(replacementPath, expected.id, expected.path, expected.fingerprint);
    if (result.changes) this.filenames = undefined;
    return result.changes === 1;
  }

  /** Refresh bytes at the exact saved path without changing its library identity or import origin. */
  refreshSavedMedia(state: T, expected: StoredMedia, fingerprint: string, dropbox?: DropboxSnapshot): boolean {
    return this.writeTransaction(() => {
      const current = this.media(expected.id);
      if (!current || current.path !== expected.path || current.fingerprint !== expected.fingerprint ||
          current.dropbox?.size !== expected.dropbox?.size || current.dropbox?.mtimeMs !== expected.dropbox?.mtimeMs ||
          !!dropbox !== !!current.dropbox) return false;
      this.db.prepare('UPDATE media SET fingerprint=? WHERE id=?').run(fingerprint, current.id);
      if (dropbox) this.db.prepare('UPDATE dropbox_media SET size=?, mtime_ms=? WHERE version_id=?')
        .run(dropbox.size, dropbox.mtimeMs, current.id);
      this.writeState(state);
      return true;
    });
  }

  /** Remove the exact retired cache link while keeping the recording and its metadata. */
  detachCachedMedia(expected: StoredMedia): boolean {
    this.assertAuthority();
    const result = this.db.prepare(`DELETE FROM media WHERE id = ? AND path = ? AND fingerprint = ?
      AND NOT EXISTS (SELECT 1 FROM library_media_origins WHERE version_id = media.id)
      AND NOT EXISTS (SELECT 1 FROM dropbox_media WHERE version_id = media.id)`)
      .run(expected.id, expected.path, expected.fingerprint);
    if (result.changes) this.filenames = undefined;
    return result.changes === 1;
  }

  /** The host confirmed changed bytes. Reject stale links and library duplicates in the same transaction. */
  replaceMedia(state: T, expected: StoredMedia, replacement: Omit<StoredMedia, 'id'>): 'updated' | 'duplicate' | 'stale' {
    return this.writeTransaction(() => {
      if (this.byFingerprint(replacement.fingerprint)) return 'duplicate';
      const result = this.db.prepare('UPDATE media SET path = ?, fingerprint = ? WHERE id = ? AND path = ? AND fingerprint = ?')
        .run(replacement.path, replacement.fingerprint, expected.id, expected.path, expected.fingerprint);
      if (result.changes !== 1) return 'stale';
      this.filenames = undefined;
      this.db.prepare('DELETE FROM library_media_origins WHERE version_id = ?').run(expected.id);
      this.writeState(state);
      return 'updated';
    });
  }

  checkpoint(generation: string, position: number): void {
    this.assertAuthority();
    this.db.prepare('INSERT INTO checkpoint (id, generation, position) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET generation=excluded.generation, position=excluded.position').run(generation, position);
  }

  position(generation: string): number {
    const row = this.db.prepare('SELECT position FROM checkpoint WHERE id = 1 AND generation = ?').get(generation) as { position: number } | undefined;
    return row?.position ?? 0;
  }

  addMissingSongRequest(request: MissingSongRequest): void {
    this.assertAuthority();
    this.db.prepare('INSERT INTO missing_song_requests (id, singer, title, artist, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(request.id, request.singer, request.title, request.artist, request.createdAt);
  }

  missingSongRequests(): MissingSongRequest[] {
    const rows = this.db.prepare('SELECT id, singer, title, artist, created_at AS createdAt FROM missing_song_requests ORDER BY created_at DESC, rowid DESC').all() as unknown as MissingSongRequest[];
    return rows.map(row => ({ ...row }));
  }

  /** Host-only review data; existing local and guest requests start pending without rewriting them. */
  missingSongReviews(): MissingSongReview[] {
    return this.db.prepare(`SELECT request.id, request.singer, request.title, request.artist, request.created_at AS createdAt,
      COALESCE(review.status, 'pending') AS status, review.updated_at AS updatedAt
      FROM missing_song_requests request LEFT JOIN missing_song_request_reviews review ON review.request_id = request.id
      ORDER BY request.created_at DESC, request.rowid DESC`).all() as unknown as MissingSongReview[];
  }

  /** Reject stale reviews and unknown requests without modifying request/guest identity rows. */
  setMissingSongStatus(id: string, expected: MissingSongStatus, next: MissingSongStatus): boolean {
    this.assertAuthority();
    if (typeof id !== 'string' || !id || id.length > 200 || !isMissingSongStatus(expected) || !isMissingSongStatus(next)) throw new Error('Invalid missing-song review.');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const row = this.db.prepare(`SELECT COALESCE(review.status, 'pending') AS status FROM missing_song_requests request
        LEFT JOIN missing_song_request_reviews review ON review.request_id = request.id WHERE request.id = ?`).get(id) as { status: string } | undefined;
      if (!row || row.status !== expected) { this.db.exec('COMMIT'); return false; }
      if (expected !== next) this.db.prepare(`INSERT INTO missing_song_request_reviews (request_id, status, updated_at) VALUES (?, ?, ?)
        ON CONFLICT(request_id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at`).run(id, next, new Date().toISOString());
      this.db.exec('COMMIT'); return true;
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }

  close(): void { this.db.close(); }
}
