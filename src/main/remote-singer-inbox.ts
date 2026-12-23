import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { MAX_SINGER_INBOX_EVENTS, parseSingerInboxEvents, type SingerInboxEvent, type SingerInboxHostKind } from '../domain/singer-inbox';

const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const RETENTION_MS = 7 * 24 * 60 * 60_000;
type StoredActor = { singerId: string; accountHash?: string; name?: string; message?: string };
type LinkedActor = Required<StoredActor> & { eventId: string };

const hasTable = (db: DatabaseSync, name: string) =>
  !!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name);

/** Run on opening a host database, including shows without an open remote room. */
export function pruneStoredSingerInbox(db: DatabaseSync, now = Date.now()): void {
  if (hasTable(db, 'remote_singer_inbox'))
    db.prepare('DELETE FROM remote_singer_inbox WHERE created_at < ?').run(now - RETENTION_MS);
  if (hasTable(db, 'remote_dj_alert_receipts'))
    db.prepare('DELETE FROM remote_dj_alert_receipts WHERE created_at < ?').run(now - RETENTION_MS);
}

/** Part of the same roster deletion transaction as guest capability revocation. */
export function deleteStoredSingerInbox(db: DatabaseSync, singerId: string): void {
  if (!hasTable(db, 'remote_singer_inbox')) return;
  const columns = db.prepare('PRAGMA table_info(remote_singer_inbox)').all() as { name: string }[];
  db.prepare('DELETE FROM remote_singer_inbox WHERE singer_id=?').run(singerId);
  // Older notifications may have a private display name embedded in the body
  // without any stable actor identity. Their origin cannot be inferred safely.
  // Drop these three unattributed notice types on roster deletion, keeping
  // independently addressed DJ and system receipts for their other recipients.
  const offerKinds = "kind IN ('offer-received','offer-accepted','offer-declined')";
  if (columns.some(column => column.name === 'actor_singer_id')) {
    db.prepare(`DELETE FROM remote_singer_inbox WHERE actor_singer_id=? OR (actor_singer_id IS NULL AND ${offerKinds})`).run(singerId);
  } else {
    db.exec(`DELETE FROM remote_singer_inbox WHERE ${offerKinds}`);
  }
}

/** Private events are committed with the guest command receipt, outside public show state. */
export class RemoteSingerInbox {
  constructor(private readonly db: DatabaseSync, now = Date.now()) {
    db.exec(`CREATE TABLE IF NOT EXISTS remote_singer_inbox (
      room_key TEXT NOT NULL, singer_id TEXT NOT NULL, id TEXT NOT NULL, kind TEXT NOT NULL,
      body TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (room_key, singer_id, id));
      CREATE INDEX IF NOT EXISTS remote_singer_inbox_recent
        ON remote_singer_inbox(room_key, singer_id, created_at);
      CREATE INDEX IF NOT EXISTS remote_singer_inbox_age ON remote_singer_inbox(created_at);
      CREATE TABLE IF NOT EXISTS remote_dj_alert_receipts (
        room_key TEXT NOT NULL, command_id TEXT NOT NULL, fingerprint TEXT NOT NULL, recipient_count INTEGER NOT NULL,
        created_at INTEGER NOT NULL, PRIMARY KEY (room_key, command_id));
      CREATE INDEX IF NOT EXISTS remote_dj_alert_receipts_age ON remote_dj_alert_receipts(created_at);`);
    // Older host databases already have the durable inbox. Its events remain usable
    // without a profile reference. Only newly committed verified actors get metadata.
    const columns = new Set((db.prepare('PRAGMA table_info(remote_singer_inbox)').all() as { name: string }[]).map(row => row.name));
    for (const column of ['actor_singer_id', 'actor_account_hash', 'actor_name', 'actor_message']) {
      if (!columns.has(column)) db.exec('ALTER TABLE remote_singer_inbox ADD COLUMN ' + column + ' TEXT');
    }
    this.prune(now);
  }

  private prune(now: number): void {
    this.db.prepare('DELETE FROM remote_singer_inbox WHERE created_at < ?').run(now - RETENTION_MS);
    this.db.prepare('DELETE FROM remote_dj_alert_receipts WHERE created_at < ?').run(now - RETENTION_MS);
  }

  record(room: string, singerId: string, kind: SingerInboxHostKind, body: string, seed: string, now: number, actor?: StoredActor) {
    const id = digest(['singer-inbox-v1', room, kind, seed]);
    this.db.prepare(`INSERT OR IGNORE INTO remote_singer_inbox
      (room_key,singer_id,id,kind,body,created_at,actor_singer_id,actor_account_hash,actor_name,actor_message)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(room, singerId, id, kind, body, now, actor?.singerId ?? null,
      actor?.accountHash ?? null, actor?.name ?? null, actor?.message ?? null);
    this.db.prepare(`DELETE FROM remote_singer_inbox WHERE room_key=? AND singer_id=? AND id NOT IN (
      SELECT id FROM remote_singer_inbox WHERE room_key=? AND singer_id=? ORDER BY created_at DESC, rowid DESC LIMIT ?)`)
      .run(room, singerId, room, singerId, MAX_SINGER_INBOX_EVENTS);
    this.prune(now);
  }

  forSinger(room: string, singerId: string, now: number): SingerInboxEvent[] {
    this.prune(now);
    const rows = this.db.prepare(`SELECT id, kind, body, created_at AS createdAt FROM remote_singer_inbox
      WHERE room_key=? AND singer_id=? AND created_at>=? ORDER BY created_at DESC, rowid DESC LIMIT ?`)
      .all(room, singerId, now - RETENTION_MS, MAX_SINGER_INBOX_EVENTS);
    return parseSingerInboxEvents(rows, false) ?? [];
  }
  actorsForSinger(room: string, singerId: string, now: number): LinkedActor[] {
    this.prune(now);
    return this.db.prepare(`SELECT id AS eventId,actor_singer_id AS singerId,actor_account_hash AS accountHash,
      actor_name AS name,actor_message AS message FROM remote_singer_inbox
      WHERE room_key=? AND singer_id=? AND created_at>=? AND actor_account_hash IS NOT NULL
      AND actor_singer_id IS NOT NULL AND actor_name IS NOT NULL AND actor_message IS NOT NULL
      ORDER BY created_at DESC,rowid DESC LIMIT ?`).all(room, singerId, now - RETENTION_MS, MAX_SINGER_INBOX_EVENTS) as LinkedActor[];
  }
  recent(room: string, now: number): { id: string; kind: SingerInboxHostKind; singerId: string; createdAt: number }[] {
    this.prune(now);
    return this.db.prepare(`SELECT id, kind, singer_id AS singerId, created_at AS createdAt FROM remote_singer_inbox
      WHERE room_key=? AND created_at>? ORDER BY created_at DESC, rowid DESC LIMIT 500`)
      .all(room, now - 120_000) as { id: string; kind: SingerInboxHostKind; singerId: string; createdAt: number }[];
  }

  directAlert(room: string, commandId: string, body: string, target: string | null, recipients: readonly string[], now: number): number {
    this.prune(now);
    const fingerprint = digest([target, body]);
    const previous = this.db.prepare('SELECT fingerprint, recipient_count AS count FROM remote_dj_alert_receipts WHERE room_key=? AND command_id=?')
      .get(room, commandId) as { fingerprint: string; count: number } | undefined;
    if (previous) {
      if (previous.fingerprint !== fingerprint) throw new Error('This alert ID was already used.');
      return previous.count;
    }
    if (!recipients.length) throw new Error('No matching singers have joined this room.');
    const recent = this.db.prepare('SELECT COUNT(*) AS count FROM remote_dj_alert_receipts WHERE room_key=? AND created_at>?').get(room, now - 60_000) as { count: number };
    if (recent.count >= 20) throw new Error('Too many alerts were sent. Try again shortly.');
    // One event ID across the intended recipients supports deduplication with provider delivery.
    for (const singerId of recipients) this.record(room, singerId, 'dj-alert', body, commandId, now);
    this.db.prepare('INSERT INTO remote_dj_alert_receipts VALUES (?, ?, ?, ?, ?)').run(room, commandId, fingerprint, recipients.length, now);
    return recipients.length;
  }
}
