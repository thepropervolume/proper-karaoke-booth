import type { DatabaseSync } from 'node:sqlite';
import {
  MAX_MODERATION_MEMBERS, MAX_MODERATION_PHOTOS, type RoomModerationReport,
  type RoomReportReason, type RoomReportTarget,
} from '../domain/room-moderation';

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const MAX_REPORTS = 1000;

type Block = { actor: string; subject: string; singerId: string; name: string };
type Photo = { id: string; singerId: string; name: string; displayedAt: number };
type ModerationReceipt = { fingerprint: string; id: string };
type ReportRow = {
  id: string; createdAt: number; reason: RoomReportReason; kind: RoomReportTarget['kind']; targetId: string;
  reporterName: string; subjectName: string; resolvedAt: number | null;
};

/** Called within RemoteQueue's transaction for writes so actions and receipts commit together. */
export class RemoteModerationStore {
  constructor(private readonly db: DatabaseSync) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS remote_moderation_blocks (
        room TEXT NOT NULL, show_id TEXT NOT NULL, actor TEXT NOT NULL, actor_singer_id TEXT NOT NULL,
        subject TEXT NOT NULL, singer_id TEXT NOT NULL, name TEXT NOT NULL, created_at INTEGER NOT NULL,
        PRIMARY KEY (room, actor, subject)
      );
      CREATE INDEX IF NOT EXISTS remote_moderation_block_subject ON remote_moderation_blocks (room, subject);
      CREATE TABLE IF NOT EXISTS remote_moderation_receipts (
        room TEXT NOT NULL, show_id TEXT NOT NULL, actor TEXT NOT NULL, actor_singer_id TEXT NOT NULL,
        command_id TEXT NOT NULL, fingerprint TEXT NOT NULL, id TEXT NOT NULL, action TEXT NOT NULL, created_at INTEGER NOT NULL,
        PRIMARY KEY (room, actor, command_id)
      );
      CREATE INDEX IF NOT EXISTS remote_moderation_receipt_time ON remote_moderation_receipts (created_at);
      CREATE TABLE IF NOT EXISTS remote_moderation_reports (
        id TEXT PRIMARY KEY, show_id TEXT NOT NULL, created_at INTEGER NOT NULL, reason TEXT NOT NULL,
        kind TEXT NOT NULL, target_id TEXT NOT NULL, reporter_name TEXT NOT NULL, subject_name TEXT NOT NULL, resolved_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS remote_moderation_report_show ON remote_moderation_reports (show_id, created_at DESC, id);
      CREATE TABLE IF NOT EXISTS remote_moderation_photos (
        id TEXT PRIMARY KEY, room TEXT NOT NULL, singer_id TEXT NOT NULL, name TEXT NOT NULL, created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS remote_moderation_photo_room ON remote_moderation_photos (room, created_at DESC, id);
    `);
  }

  blocks(room: string, keys: readonly string[]): Block[] {
    const identities = JSON.stringify(keys);
    return this.db.prepare(`SELECT actor, subject, singer_id AS singerId, name FROM remote_moderation_blocks
      WHERE room = ? AND (actor IN (SELECT value FROM json_each(?)) OR subject IN (SELECT value FROM json_each(?)))
      ORDER BY created_at DESC, singer_id`).all(room, identities, identities) as Block[];
  }

  /** Preserve actions for the exact seat that verified an account, not other seats on its device. */
  linkAccount(showId: string, singerId: string, from: string, account: string): void {
    if (from === account) return;
    this.db.prepare(`UPDATE OR IGNORE remote_moderation_blocks SET actor = ?
      WHERE show_id = ? AND actor_singer_id = ? AND actor = ? AND subject <> ?`)
      .run(account, showId, singerId, from, account);
    this.db.prepare(`DELETE FROM remote_moderation_blocks WHERE show_id = ? AND actor_singer_id = ? AND actor = ?`)
      .run(showId, singerId, from);
    this.db.prepare(`UPDATE OR IGNORE remote_moderation_blocks SET subject = ?
      WHERE show_id = ? AND singer_id = ? AND subject = ? AND actor <> ?`)
      .run(account, showId, singerId, from, account);
    this.db.prepare('DELETE FROM remote_moderation_blocks WHERE show_id = ? AND singer_id = ? AND subject = ?')
      .run(showId, singerId, from);
    this.db.prepare(`UPDATE OR IGNORE remote_moderation_receipts SET actor = ?
      WHERE show_id = ? AND actor_singer_id = ? AND actor = ?`).run(account, showId, singerId, from);
    this.db.prepare('DELETE FROM remote_moderation_receipts WHERE show_id = ? AND actor_singer_id = ? AND actor = ?')
      .run(showId, singerId, from);
  }

  block(room: string, showId: string, actor: string, actorSingerId: string, subject: string,
    singerId: string, name: string, now: number): boolean {
    this.db.prepare('DELETE FROM remote_moderation_blocks WHERE created_at < ?').run(now - 14 * DAY);
    const total = this.db.prepare('SELECT COUNT(*) AS count FROM remote_moderation_blocks').get() as { count: number };
    if (total.count >= 10_000) throw new Error('This host cannot save more blocks. Try removing an existing block.');
    return Number(this.db.prepare(`INSERT INTO remote_moderation_blocks
      (room, show_id, actor, actor_singer_id, subject, singer_id, name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT DO NOTHING`).run(room, showId, actor, actorSingerId, subject, singerId, name, now).changes) > 0;
  }

  unblock(room: string, actor: string, subject: string): void {
    this.db.prepare('DELETE FROM remote_moderation_blocks WHERE room = ? AND actor = ? AND subject = ?').run(room, actor, subject);
  }

  receipt(room: string, actors: readonly string[], commandId: string): ModerationReceipt | undefined {
    return this.db.prepare(`SELECT fingerprint, id FROM remote_moderation_receipts
      WHERE room = ? AND actor IN (SELECT value FROM json_each(?)) AND command_id = ? LIMIT 1`)
      .get(room, JSON.stringify(actors), commandId) as ModerationReceipt | undefined;
  }

  saveReceipt(room: string, showId: string, actorSingerId: string, actors: readonly string[], commandId: string,
    fingerprint: string, id: string, action: string, now: number): void {
    this.db.prepare('DELETE FROM remote_moderation_receipts WHERE created_at < ?').run(now - 2 * DAY);
    const rates = this.db.prepare(`SELECT COUNT(*) AS total,
      COUNT(CASE WHEN created_at >= ? AND action = 'report' AND actor IN (SELECT value FROM json_each(?)) THEN 1 END) AS reports,
      COUNT(CASE WHEN created_at >= ? AND actor IN (SELECT value FROM json_each(?)) THEN 1 END) AS actions
      FROM remote_moderation_receipts`).get(now - HOUR, JSON.stringify(actors), now - 15 * 60_000, JSON.stringify(actors)) as {
        total: number; reports: number; actions: number;
      };
    if (rates.total >= 10_000 || rates.actions >= 24 || action === 'report' && rates.reports >= 5)
      throw new Error('Room safety actions are temporarily limited. Try again later.');
    this.db.prepare(`INSERT INTO remote_moderation_receipts
      (room, show_id, actor, actor_singer_id, command_id, fingerprint, id, action, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(room, showId, actors[0], actorSingerId, commandId, fingerprint, id, action, now);
  }

  report(showId: string, id: string, now: number, target: RoomReportTarget, reason: RoomReportReason,
    reporterName: string, subjectName: string): void {
    this.db.prepare(`DELETE FROM remote_moderation_reports WHERE resolved_at IS NOT NULL AND resolved_at < ?`).run(now - 30 * DAY);
    const total = this.db.prepare('SELECT COUNT(*) AS count FROM remote_moderation_reports').get() as { count: number };
    if (total.count >= MAX_REPORTS) throw new Error('The host’s report inbox is full.');
    this.db.prepare(`INSERT INTO remote_moderation_reports (id, show_id, created_at, reason, kind, target_id, reporter_name, subject_name)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(id, showId, now, reason, target.kind, target.id, reporterName, subjectName);
  }

  reports(showId: string): RoomModerationReport[] {
    const rows = this.db.prepare(`SELECT id, created_at AS createdAt, reason, kind, target_id AS targetId,
      reporter_name AS reporterName, subject_name AS subjectName, resolved_at AS resolvedAt
      FROM remote_moderation_reports WHERE show_id = ? ORDER BY resolved_at IS NOT NULL, created_at DESC, id LIMIT ?`)
      .all(showId, MAX_REPORTS) as ReportRow[];
    return rows.map(({ id, createdAt, reason, kind, targetId, reporterName, subjectName, resolvedAt }) => ({
      id, createdAt, reason, target: { kind, id: targetId }, reporterName, subjectName,
      ...(resolvedAt === null ? { status: 'open' as const } : { status: 'resolved' as const, resolvedAt }),
    }));
  }

  resolve(showId: string, id: string, now: number): boolean {
    return Number(this.db.prepare('UPDATE remote_moderation_reports SET resolved_at = COALESCE(resolved_at, ?) WHERE show_id = ? AND id = ?')
      .run(now, showId, id).changes) > 0;
  }

  photos(room: string, now: number): Photo[] {
    return this.db.prepare(`SELECT id, singer_id AS singerId, name, created_at AS displayedAt FROM remote_moderation_photos
      WHERE room = ? AND created_at >= ? ORDER BY created_at DESC, rowid DESC LIMIT ?`)
      .all(room, now - HOUR, MAX_MODERATION_PHOTOS) as Photo[];
  }

  recordPhoto(room: string, id: string, singerId: string, name: string, now: number): void {
    this.db.prepare('DELETE FROM remote_moderation_photos WHERE created_at < ?').run(now - HOUR);
    this.db.prepare('INSERT INTO remote_moderation_photos (id, room, singer_id, name, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(id, room, singerId, name, now);
    this.db.prepare(`DELETE FROM remote_moderation_photos WHERE id IN (
      SELECT id FROM remote_moderation_photos WHERE room = ? ORDER BY created_at DESC, rowid DESC LIMIT -1 OFFSET ?
    )`).run(room, MAX_MODERATION_PHOTOS);
    this.db.prepare(`DELETE FROM remote_moderation_photos WHERE id IN (
      SELECT id FROM remote_moderation_photos ORDER BY created_at DESC, rowid DESC LIMIT -1 OFFSET ?
    )`).run(MAX_MODERATION_MEMBERS * MAX_MODERATION_PHOTOS);
  }
}
