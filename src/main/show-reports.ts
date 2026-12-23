import { randomUUID } from 'node:crypto';
import { closeSync, constants, fchmodSync, fstatSync, openSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { isManagedLibrarySource } from '../domain/managed-library';
import { isSingaSource } from '../domain/streaming-source';
import type { Version } from '../domain';
import type { ShowReportDetails, ShowReportPage, ShowReportPeriod, ShowReportSummary } from '../domain/show-reports';

const IDLE_LIMIT = 90 * 60_000;
const CHECKPOINT_INTERVAL = 5_000;
const PAGE_SIZE = 25;
const TRACK_PAGE_SIZE = 50;

type ActiveReport = { id: string; showId: string };
type Track = { generation: string; version: Version; singerIds: readonly (string | null | undefined)[] };
type Observation = { generation: string; position: number; at: number };

function trackIdentifier(version: Version): string {
  const source = version.source;
  if (!source || source.provider === 'dropbox' || source.provider === 'singa' || isManagedLibrarySource(source)) return version.id;
  if (source.provider === 'karafun') return source.catalog === 'catalog' ? `KV-${source.songId}` : `karafun-community:${source.songId}`;
  return `${source.provider}:${source.videoId}`;
}

/** Private, per-installation history that persists when the host loads another session. */
export class ShowReports {
  private readonly db: DatabaseSync;
  private observation: Observation | null = null;
  private tracked: { generation: string; lastProgressAt: number; lastWriteAt: number } | null = null;

  constructor(path: string) {
    if (path !== ':memory:' && process.platform !== 'win32') {
      const file = openSync(path, constants.O_CREAT | constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK, 0o600);
      try {
        if (!fstatSync(file).isFile()) throw new Error('Expected a local show report database file.');
        fchmodSync(file, 0o600);
      } finally { closeSync(file); }
    }
    this.db = new DatabaseSync(path);
    try {
      this.db.exec(`
        PRAGMA journal_mode=WAL;
        PRAGMA synchronous=FULL;
        PRAGMA foreign_keys=ON;
        CREATE TABLE IF NOT EXISTS reports (
          id TEXT PRIMARY KEY, show_id TEXT NOT NULL, started_at INTEGER NOT NULL,
          last_at INTEGER NOT NULL, ended INTEGER NOT NULL DEFAULT 0
        );
        CREATE INDEX IF NOT EXISTS reports_started ON reports(started_at DESC, id);
        CREATE INDEX IF NOT EXISTS reports_active ON reports(last_at DESC) WHERE ended=0;
        CREATE TABLE IF NOT EXISTS report_tracks (
          generation TEXT PRIMARY KEY, report_id TEXT NOT NULL REFERENCES reports(id),
          recorded_at INTEGER NOT NULL, song_id TEXT NOT NULL, title TEXT NOT NULL, artist TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS report_tracks_order ON report_tracks(report_id, recorded_at, generation);
        CREATE TABLE IF NOT EXISTS report_singers (
          report_id TEXT NOT NULL REFERENCES reports(id), singer_id TEXT NOT NULL, PRIMARY KEY(report_id, singer_id)
        );
        CREATE TABLE IF NOT EXISTS report_engagement (
          event_id TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('photo','applause')),
          report_id TEXT NOT NULL REFERENCES reports(id), PRIMARY KEY(event_id, kind)
        );
        CREATE INDEX IF NOT EXISTS report_engagement_counts ON report_engagement(report_id, kind);
      `);
    } catch (error) {
      this.db.close();
      throw error;
    }
  }

  /** Require movement between confirmed renderer observations to count actual playback. */
  observe(showId: string, track: Track, position: number, now: number): void {
    if (isSingaSource(track.version.source)) return;
    const prior = this.observation;
    this.observation = { generation: track.generation, position, at: now };
    const elapsed = prior && now - prior.at;
    if (!prior || prior.generation !== track.generation || elapsed === null || elapsed < 0 || elapsed > 10_000 ||
        position <= prior.position || position - prior.position > elapsed / 1000 * 2 + 0.4) return;
    if (this.tracked?.generation === track.generation && now - this.tracked.lastWriteAt < CHECKPOINT_INTERVAL) {
      this.tracked.lastProgressAt = now;
      return;
    }
    this.transaction(() => {
      const known = this.db.prepare('SELECT report_id AS reportId FROM report_tracks WHERE generation=?').get(track.generation) as { reportId: string } | undefined;
      const active = this.active(now);
      if (known) {
        // Resuming a saved performance must never count the same generation in another show.
        if (known.reportId === active?.id) this.touch(known.reportId, now);
        return;
      }
      this.recordTrack(showId, track, prior.at, now, active);
    });
    this.tracked = { generation: track.generation, lastProgressAt: now, lastWriteAt: now };
  }

  /** Singa's browser owns playback. An explicit host completion is the only
   * reportable confirmation; no playback position or start time is inferred. */
  recordExternalCompletion(showId: string, track: Track, now: number): void {
    if (!isSingaSource(track.version.source)) return;
    this.transaction(() => {
      if (this.db.prepare('SELECT 1 FROM report_tracks WHERE generation=?').get(track.generation)) return;
      this.recordTrack(showId, track, now, now, this.active(now));
    });
  }

  /** Pausing or seeking fences position comparisons. The last honest sample caps duration. */
  resetObservation(): void {
    this.observation = null;
    const tracked = this.tracked;
    this.tracked = null;
    if (!tracked || tracked.lastProgressAt <= tracked.lastWriteAt) return;
    const active = this.active(tracked.lastProgressAt);
    if (active) {
      const row = this.db.prepare('SELECT 1 FROM report_tracks WHERE generation=? AND report_id=?').get(tracked.generation, active.id);
      if (row) this.touch(active.id, tracked.lastProgressAt);
    }
  }

  engagement(showId: string, kind: 'photo' | 'applause', eventId: string, at: number): void {
    const active = this.active(at);
    if (active?.showId !== showId) return;
    this.db.prepare('INSERT OR IGNORE INTO report_engagement(event_id,kind,report_id) VALUES(?,?,?)').run(eventId, kind, active.id);
  }

  finish(now: number): void {
    this.resetObservation();
    const active = this.active(now);
    if (active) this.db.prepare('UPDATE reports SET ended=1 WHERE id=?').run(active.id);
  }

  page(period: ShowReportPeriod, page: number, now: number): ShowReportPage {
    const since = period === 'all' ? 0 : now - Number(period) * 86_400_000;
    const totals = this.db.prepare(`
      SELECT COUNT(*) AS shows, COALESCE(SUM(last_at-started_at),0) AS durationMs,
        (SELECT COUNT(*) FROM report_tracks t JOIN reports s ON t.report_id=s.id WHERE s.started_at>=?) AS tracks
      FROM reports WHERE started_at>=?
    `).get(since, since) as ShowReportPage['totals'];
    const offset = Math.max(0, Math.min(page, Math.max(0, Math.ceil(totals.shows / PAGE_SIZE) - 1)));
    const active = this.active(now);
    const rows = this.db.prepare(`
      SELECT s.id, s.started_at AS startedAt, s.last_at-s.started_at AS durationMs,
        (SELECT COUNT(*) FROM report_tracks WHERE report_id=s.id) AS tracks,
        (SELECT COUNT(*) FROM report_singers WHERE report_id=s.id) AS singers,
        (SELECT COUNT(*) FROM report_engagement WHERE report_id=s.id AND kind='photo') AS photos,
        (SELECT COUNT(*) FROM report_engagement WHERE report_id=s.id AND kind='applause') AS applause
      FROM reports s WHERE started_at>=? ORDER BY started_at DESC, id LIMIT ? OFFSET ?
    `).all(since, PAGE_SIZE, offset * PAGE_SIZE) as Omit<ShowReportSummary, 'active'>[];
    return { totals: { ...totals }, rows: rows.map(row => ({ ...row, active: row.id === active?.id })),
      page: offset, pageCount: Math.ceil(totals.shows / PAGE_SIZE), active: !!active };
  }

  details(reportId: string, page: number): ShowReportDetails {
    const total = this.db.prepare('SELECT COUNT(*) AS count FROM report_tracks WHERE report_id=?').get(reportId) as { count: number };
    const pageCount = Math.ceil(total.count / TRACK_PAGE_SIZE);
    const offset = Math.max(0, Math.min(page, Math.max(0, pageCount - 1)));
    const tracks = this.db.prepare(`
      SELECT generation AS id, song_id AS songId, title, artist FROM report_tracks
      WHERE report_id=? ORDER BY recorded_at, generation LIMIT ? OFFSET ?
    `).all(reportId, TRACK_PAGE_SIZE, offset * TRACK_PAGE_SIZE) as ShowReportDetails['tracks'];
    return { tracks: tracks.map(track => ({ ...track })), page: offset, pageCount };
  }

  close(): void {
    try { this.resetObservation(); } finally { this.db.close(); }
  }

  private active(now: number): ActiveReport | undefined {
    return this.db.prepare(`
      SELECT id, show_id AS showId FROM reports
      WHERE ended=0 AND last_at>? ORDER BY last_at DESC LIMIT 1
    `).get(now - IDLE_LIMIT) as ActiveReport | undefined;
  }

  private recordTrack(showId: string, track: Track, recordedAt: number, now: number, active: ActiveReport | undefined): void {
    const current = active?.showId === showId ? active : { id: randomUUID(), showId };
    if (current !== active) {
      this.db.exec('UPDATE reports SET ended=1 WHERE ended=0');
      this.db.prepare('INSERT INTO reports(id,show_id,started_at,last_at) VALUES(?,?,?,?)').run(current.id, showId, recordedAt, now);
    }
    this.db.prepare('INSERT INTO report_tracks VALUES(?,?,?,?,?,?)')
      .run(track.generation, current.id, recordedAt, trackIdentifier(track.version), track.version.title, track.version.artist);
    const singer = this.db.prepare('INSERT OR IGNORE INTO report_singers VALUES(?,?)');
    for (const id of track.singerIds) if (id) singer.run(current.id, id);
    this.touch(current.id, now);
  }

  private touch(id: string, at: number): void {
    this.db.prepare('UPDATE reports SET last_at=MAX(last_at,?) WHERE id=?').run(at, id);
  }

  private transaction(write: () => void): void {
    this.db.exec('BEGIN IMMEDIATE');
    try { write(); this.db.exec('COMMIT'); }
    catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
}
