import { createHash, randomBytes } from 'node:crypto';
import type { Pool, PoolConnection, RowDataPacket, ResultSetHeader } from 'mysql2/promise';
import { parsePublicSingerProfile, type PublicSingerProfile } from '../domain/singer-songbook';
import { PUBLIC_PROFILE_RULES_VERSION, type PublicProfileSafetyAction, type PublicProfileSafetyStatus } from '../domain/public-profile-safety';
import { publicSongbookProfile, readStoredSongbook, type StoredSongbookRow } from './songbook';
import { checkAccountUsernames } from './mysql-account-usernames';
import { canonicalAccountUsername } from '../domain/account-username';

type CandidateRow = RowDataPacket & Partial<StoredSongbookRow> & { accountId: number; name: string; bio: string | null; avatar: string | null; username?: string | null;
  consentVersion: string | null; approvedHash: string | null; suspended: number | null };
type Candidate = { accountId: number; consent: boolean; suspended: boolean; approvedHash: string | null; profile: PublicSingerProfile | null; digest: string | null };
type Database = Pool | PoolConnection;
const publicId = () => randomBytes(32).toString('base64url');
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const candidateColumns = 'a.id AS accountId,a.name,p.bio,p.avatar,s.revision,s.data_json AS dataJson,s.public_slug AS publicSlug,s.operations_json AS operationsJson,r.consent_version AS consentVersion,r.approved_hash AS approvedHash,r.suspended';
const candidateTables = 'FROM booth_accounts a LEFT JOIN booth_account_profiles p ON p.account_id=a.id LEFT JOIN booth_account_songbooks s ON s.account_id=a.id LEFT JOIN booth_public_profile_reviews r ON r.account_id=a.id';
const BLOCK_LIMIT = 200;
const RESOLVED_RETENTION_MS = 90 * 24 * 60 * 60_000;

export class PublicProfileSafetyError extends Error {
  constructor(readonly status: number, readonly code: string) { super(code); }
}
const fail = (status: number, code: string): never => { throw new PublicProfileSafetyError(status, code); };
export function publicProfileDigest(profile: PublicSingerProfile): string {
  return sha256('tpv-public-profile-v1:' + JSON.stringify(profile));
}
function candidate(row: CandidateRow): Candidate {
  const projected = row.dataJson == null ? null : publicSongbookProfile(readStoredSongbook(row as StoredSongbookRow), row.name, row.bio ?? '', row.avatar);
  // Validate even the public projection before it can enter review or public responses.
  const profile = projected && parsePublicSingerProfile({ ...projected, ...(row.username && { username: row.username }) });
  return { accountId: row.accountId, consent: row.consentVersion === PUBLIC_PROFILE_RULES_VERSION,
    suspended: row.suspended === 1, approvedHash: row.approvedHash, profile, digest: profile ? publicProfileDigest(profile) : null };
}
function published(value: Candidate | null): value is Candidate & { profile: PublicSingerProfile; digest: string } {
  return !!value?.profile && !!value.digest && value.consent && !value.suspended && value.approvedHash === value.digest;
}
function publication(value: Candidate): PublicProfileSafetyStatus['publication'] {
  if (value.suspended) return 'suspended';
  if (!value.profile) return 'private';
  if (!value.consent) return 'needs-consent';
  return published(value) ? 'published' : 'pending';
}

export interface PublicProfileSafety {
  readPublic(slug: string, viewer?: number): Promise<PublicProfileResponse | null>;
  readPublicByUsername?(username: string, viewer?: number): Promise<PublicProfileResponse | null>;
  reference?(ownerId: number, viewerId?: number): Promise<string | undefined>;
  status(ownerId: number): Promise<PublicProfileSafetyStatus>;
  mutate(ownerId: number, tokenHash: string, input: PublicProfileSafetyAction, now: () => number): Promise<{ receipt?: string }>;
}

type PublicProfileResponse = { profile: PublicSingerProfile; contentHash: string; ownProfile?: true; username?: string };

function publicResponse(found: Candidate | null, viewer?: number): PublicProfileResponse | null {
  if (!published(found)) return null;
  // Keep the legacy public profile shape strict. The separately reviewed
  // username is advertised alongside it for clients that know about handles.
  const { username, ...profile } = found.profile;
  return { profile, contentHash: found.digest, ...(username && { username }),
    ...(found.accountId === viewer ? { ownProfile: true as const } : {}) };
}

/** Durable account-bound publication, moderation, and public-profile blocks. No public reviewer transport. */
export class MySqlPublicProfileSafety implements PublicProfileSafety {
  private usernamesEnabled = false;
  constructor(private readonly pool: Pool) {}
  private get columns() { return candidateColumns + (this.usernamesEnabled ? ',u.username' : ''); }
  private get tables() { return candidateTables + (this.usernamesEnabled ? ' LEFT JOIN booth_account_usernames u ON u.account_id=a.id' : ''); }
  async check(requireUsernames = false): Promise<boolean> {
    this.usernamesEnabled = await checkAccountUsernames(this.pool).catch(() => false);
    if (requireUsernames && !this.usernamesEnabled) return false;
    await this.pool.execute('SELECT account_id,consent_version,approved_hash,suspended FROM booth_public_profile_reviews LIMIT 0');
    await this.pool.execute('SELECT actor_id,subject_id,block_id,display_name FROM booth_public_profile_blocks LIMIT 0');
    await this.pool.execute('SELECT reporter_id,request_id,report_id,subject_id,slug,content_hash,fingerprint,reason,details,snapshot_json,created_at,resolved_at FROM booth_public_profile_reports LIMIT 0');
    const [indices] = await this.pool.execute<(RowDataPacket & { tableName: string; indexName: string; columnList: string })[]>(`
      SELECT TABLE_NAME AS tableName,INDEX_NAME AS indexName,GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS columnList
      FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN
      ('booth_public_profile_reviews','booth_public_profile_blocks','booth_public_profile_reports') AND NON_UNIQUE=0
      GROUP BY TABLE_NAME,INDEX_NAME HAVING MAX(SUB_PART) IS NULL`);
    const [cascades] = await this.pool.execute<(RowDataPacket & { tableName: string; columnName: string })[]>(`
      SELECT k.TABLE_NAME AS tableName,k.COLUMN_NAME AS columnName FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE k
      INNER JOIN INFORMATION_SCHEMA.REFERENTIAL_CONSTRAINTS r ON r.CONSTRAINT_SCHEMA=k.CONSTRAINT_SCHEMA
      AND r.CONSTRAINT_NAME=k.CONSTRAINT_NAME AND r.TABLE_NAME=k.TABLE_NAME
      WHERE k.TABLE_SCHEMA=DATABASE() AND k.TABLE_NAME IN ('booth_public_profile_reviews','booth_public_profile_blocks','booth_public_profile_reports')
      AND k.REFERENCED_TABLE_SCHEMA=DATABASE() AND k.REFERENCED_TABLE_NAME='booth_accounts'
      AND k.REFERENCED_COLUMN_NAME='id' AND r.DELETE_RULE='CASCADE'`);
    const hasIndex = (tableName: string, columns: string, primary = false) => indices.some(row =>
      row.tableName === tableName && row.columnList === columns && (!primary || row.indexName === 'PRIMARY'));
    const hasCascade = (tableName: string, columnName: string) => cascades.some(row => row.tableName === tableName && row.columnName === columnName);
    return hasIndex('booth_public_profile_reviews', 'account_id', true) && hasCascade('booth_public_profile_reviews', 'account_id') &&
      hasIndex('booth_public_profile_blocks', 'actor_id,subject_id', true) && hasIndex('booth_public_profile_blocks', 'block_id') &&
      hasCascade('booth_public_profile_blocks', 'actor_id') && hasCascade('booth_public_profile_blocks', 'subject_id') &&
      hasIndex('booth_public_profile_reports', 'reporter_id,request_id', true) && hasIndex('booth_public_profile_reports', 'report_id') &&
      hasCascade('booth_public_profile_reports', 'reporter_id') && hasCascade('booth_public_profile_reports', 'subject_id');
  }
  private async candidate(db: Database, key: number | string, lock = false): Promise<Candidate | null> {
    const where = typeof key === 'number' ? 'a.id=?' : 's.public_slug=?';
    const [rows] = await db.execute<CandidateRow[]>(`SELECT ${this.columns} ${this.tables} WHERE ${where}${lock ? ' FOR UPDATE' : ''}`, [key]);
    const row = rows[0];
    return row && (typeof key === 'number' || row.publicSlug === key) ? candidate(row) : null;
  }
  private async blocked(db: Database, a: number, b: number): Promise<boolean> {
    if (a === b) return false;
    const [rows] = await db.execute<RowDataPacket[]>(`SELECT 1 FROM booth_public_profile_blocks
      WHERE (actor_id=? AND subject_id=?) OR (actor_id=? AND subject_id=?) LIMIT 1`, [a, b, b, a]);
    return !!rows.length;
  }
  async readPublic(slug: string, viewer?: number): Promise<PublicProfileResponse | null> {
    // Use one query for the published content and block decision, so a changed block
    // cannot race a second read of the account/profile/songbook publication state.
    if (viewer === undefined) {
      const found = await this.candidate(this.pool, slug);
      return publicResponse(found);
    }
    const [rows] = await this.pool.execute<CandidateRow[]>(`SELECT ${this.columns} ${this.tables} WHERE s.public_slug=? AND NOT EXISTS
      (SELECT 1 FROM booth_public_profile_blocks b WHERE (b.actor_id=? AND b.subject_id=a.id) OR
        (b.actor_id=a.id AND b.subject_id=?))`, [slug, viewer, viewer]);
    const found = rows[0]?.publicSlug === slug ? candidate(rows[0]) : null;
    return publicResponse(found, viewer);
  }
  async readPublicByUsername(username: string, viewer?: number): Promise<PublicProfileResponse | null> {
    if (!this.usernamesEnabled || canonicalAccountUsername(username) !== username) return null;
    const [rows] = await this.pool.execute<CandidateRow[]>(`SELECT ${this.columns} ${this.tables} WHERE u.username=?${viewer === undefined ? '' :
      ' AND NOT EXISTS (SELECT 1 FROM booth_public_profile_blocks b WHERE (b.actor_id=? AND b.subject_id=a.id) OR (b.actor_id=a.id AND b.subject_id=?))'}`,
    viewer === undefined ? [username] : [username, viewer, viewer]);
    const found = rows[0]?.username === username ? candidate(rows[0]) : null;
    return publicResponse(found, viewer);
  }
  async reference(ownerId: number, viewerId?: number): Promise<string | undefined> {
    if (viewerId === undefined) {
      const found = await this.candidate(this.pool, ownerId);
      return published(found) ? found.profile.slug : undefined;
    }
    const [rows] = await this.pool.execute<CandidateRow[]>(`SELECT ${this.columns} ${this.tables} WHERE a.id=? AND NOT EXISTS
      (SELECT 1 FROM booth_public_profile_blocks b WHERE (b.actor_id=? AND b.subject_id=a.id) OR
        (b.actor_id=a.id AND b.subject_id=?))`, [ownerId, viewerId, viewerId]);
    const found = rows[0]?.accountId === ownerId ? candidate(rows[0]) : null;
    return published(found) ? found.profile.slug : undefined;
  }
  async status(ownerId: number, db: Database = this.pool): Promise<PublicProfileSafetyStatus> {
    const found = await this.candidate(db, ownerId);
    if (!found) return fail(401, 'UNAUTHORIZED');
    const [blocked] = await db.execute<(RowDataPacket & { id: string; name: string })[]>(`SELECT block_id AS id,display_name AS name
      FROM booth_public_profile_blocks WHERE actor_id=? ORDER BY display_name,block_id LIMIT 201`, [ownerId]);
    if (blocked.length > BLOCK_LIMIT) throw new Error('Public profile block list needs recovery.');
    return { publication: publication(found), consent: found.consent, blocked: blocked.map(({ id, name }) => ({ id, name })) };
  }
  async mutate(ownerId: number, tokenHash: string, input: PublicProfileSafetyAction, now: () => number): Promise<{ receipt?: string }> {
    const db = await this.pool.getConnection();
    try {
      await db.beginTransaction();
      const [owner] = await db.execute<RowDataPacket[]>('SELECT id FROM booth_accounts WHERE id=? FOR UPDATE', [ownerId]);
      const [session] = await db.execute<(RowDataPacket & { expiresAt: number })[]>(`SELECT expires_at AS expiresAt FROM booth_account_sessions
        WHERE account_id=? AND token_hash=? FOR UPDATE`, [ownerId, tokenHash]);
      if (!owner.length || !session[0] || session[0].expiresAt <= now()) fail(401, 'UNAUTHORIZED');
      const result = await this.apply(db, ownerId, input, now());
      await db.commit();
      return result;
    } catch (error) {
      try { await db.rollback(); } catch { db.destroy(); }
      throw error;
    } finally { db.release(); }
  }
  private async apply(db: PoolConnection, ownerId: number, input: PublicProfileSafetyAction, now: number): Promise<{ receipt?: string }> {
    if (input.action === 'consent') {
      await db.execute(`INSERT INTO booth_public_profile_reviews (account_id,consent_version) VALUES (?,?)
        ON DUPLICATE KEY UPDATE consent_version=VALUES(consent_version)`, [ownerId, input.version]);
      return {};
    }
    if (input.action === 'unblock') {
      await db.execute('DELETE FROM booth_public_profile_blocks WHERE actor_id=? AND block_id=?', [ownerId, input.id]);
      return {};
    }
    const fingerprint = input.action === 'report' ? sha256(JSON.stringify(input)) : '';
    if (input.action === 'report') {
      const [previous] = await db.execute<(RowDataPacket & { receipt: string; fingerprint: string })[]>(`SELECT report_id AS receipt,fingerprint
        FROM booth_public_profile_reports WHERE reporter_id=? AND request_id=? FOR UPDATE`, [ownerId, input.requestId]);
      if (previous[0]) {
        if (previous[0].fingerprint !== fingerprint) fail(409, 'REPORT_ID_REUSED');
        return { receipt: previous[0].receipt };
      }
    }
    const target = await this.candidate(db, input.slug, true);
    if (!published(target) || target.accountId === ownerId) return fail(404, 'PROFILE_NOT_FOUND');
    if (input.action === 'block') {
      const [existing] = await db.execute<RowDataPacket[]>('SELECT block_id FROM booth_public_profile_blocks WHERE actor_id=? AND subject_id=?',
        [ownerId, target.accountId]);
      if (existing.length) return {};
      if (await this.blocked(db, ownerId, target.accountId)) fail(404, 'PROFILE_NOT_FOUND');
      const [count] = await db.execute<(RowDataPacket & { total: number })[]>('SELECT COUNT(*) AS total FROM booth_public_profile_blocks WHERE actor_id=?', [ownerId]);
      if (count[0].total >= BLOCK_LIMIT) fail(409, 'BLOCK_LIMIT_REACHED');
      await db.execute(`INSERT INTO booth_public_profile_blocks (actor_id,subject_id,block_id,display_name) VALUES (?,?,?,?)`,
        [ownerId, target.accountId, publicId(), target.profile.name]);
      return {};
    }
    if (await this.blocked(db, ownerId, target.accountId)) fail(404, 'PROFILE_NOT_FOUND');
    if (target.digest !== input.contentHash) fail(409, 'PROFILE_CHANGED');
    const receipt = publicId();
    await db.execute(`INSERT INTO booth_public_profile_reports (reporter_id,request_id,report_id,subject_id,slug,content_hash,fingerprint,reason,details,snapshot_json,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`, [ownerId, input.requestId, receipt, target.accountId, input.slug, target.digest, fingerprint, input.reason,
      input.details, JSON.stringify(target.profile), now]);
    return { receipt };
  }

  /** Restricted operator-only candidate scan. Caller reviews actual projected content before approving. */
  async reviewQueue(after: number) {
    const [rows] = await this.pool.execute<CandidateRow[]>(`SELECT ${this.columns} ${this.tables}
      WHERE a.id>? AND s.public_slug IS NOT NULL ORDER BY a.id LIMIT 50`, [after]);
    return { next: rows.at(-1)?.accountId ?? null, candidates: rows.map(candidate)
      .filter(row => row.consent && row.profile && !row.suspended && !published(row))
      .map(row => ({ accountId: row.accountId, digest: row.digest, name: row.profile!.name })) };
  }
  async reviewCandidate(accountId: number) {
    const found = await this.candidate(this.pool, accountId);
    if (!found || !found.profile) return null;
    return { accountId, state: publication(found), consent: found.consent, suspended: found.suspended, digest: found.digest, profile: found.profile };
  }
  async reviewDecision(accountId: number, decision: 'approve' | 'suspend' | 'resume', digest?: string): Promise<void> {
    const db = await this.pool.getConnection();
    try {
      await db.beginTransaction();
      if (decision === 'approve') {
        // Serialize reviewer decisions on the review row alone. The reviewer
        // has read-only, column-scoped access to the projection source tables.
        const [review] = await db.execute<RowDataPacket[]>(
          'SELECT account_id FROM booth_public_profile_reviews WHERE account_id=? FOR UPDATE', [accountId]);
        const found = await this.candidate(db, accountId);
        if (!found) return fail(404, 'PROFILE_NOT_FOUND');
        if (!review.length || !found.consent || found.suspended || !digest || digest !== found.digest)
          return fail(409, 'PROFILE_CHANGED_OR_UNAVAILABLE');
        // Public reads compare the approved digest with a single current
        // projection. An owner edit or withdrawal during this transaction
        // therefore cannot expose anything the reviewer did not approve.
        await db.execute('UPDATE booth_public_profile_reviews SET approved_hash=? WHERE account_id=?', [digest, accountId]);
      } else {
        const [accounts] = await db.execute<RowDataPacket[]>('SELECT id FROM booth_accounts WHERE id=?', [accountId]);
        if (!accounts.length) return fail(404, 'PROFILE_NOT_FOUND');
        // The upsert serializes on the same review row. Suspension follows
        // the account across new public links; resume requires new approval.
        await db.execute(`INSERT INTO booth_public_profile_reviews (account_id,suspended) VALUES (?,?)
          ON DUPLICATE KEY UPDATE suspended=VALUES(suspended),approved_hash=NULL`, [accountId, decision === 'suspend' ? 1 : 0]);
      }
      await db.commit();
    } catch (error) {
      try { await db.rollback(); } catch { db.destroy(); }
      throw error;
    } finally { db.release(); }
  }
  async reports(after: string) {
    const [rows] = await this.pool.execute<RowDataPacket[]>(`SELECT report_id AS receipt,subject_id AS accountId,slug,content_hash AS contentHash,
      reason,details,created_at AS createdAt FROM booth_public_profile_reports
      WHERE resolved_at IS NULL AND report_id>? ORDER BY report_id LIMIT 50`, [after]);
    return rows;
  }
  async reportEvidence(receipt: string) {
    const [rows] = await this.pool.execute<(RowDataPacket & { accountId: number; contentHash: string; reason: string; details: string; snapshot: string; createdAt: number; resolvedAt: number | null })[]>(`
      SELECT subject_id AS accountId,content_hash AS contentHash,reason,details,snapshot_json AS snapshot,created_at AS createdAt,resolved_at AS resolvedAt
      FROM booth_public_profile_reports WHERE report_id=?`, [receipt]);
    const row = rows[0];
    if (!row) return null;
    const profile = parsePublicSingerProfile(JSON.parse(row.snapshot));
    if (!profile || publicProfileDigest(profile) !== row.contentHash) throw new Error('Stored report evidence is invalid.');
    return { receipt, accountId: row.accountId, contentHash: row.contentHash, reason: row.reason, details: row.details,
      createdAt: row.createdAt, resolvedAt: row.resolvedAt, profile };
  }
  async resolveReport(receipt: string, now: number): Promise<void> {
    await this.pool.execute('UPDATE booth_public_profile_reports SET resolved_at=COALESCE(resolved_at,?) WHERE report_id=?', [now, receipt]);
  }
  async pruneResolvedReports(now: number): Promise<number> {
    const [result] = await this.pool.execute<ResultSetHeader>(
      'DELETE FROM booth_public_profile_reports WHERE resolved_at<? ORDER BY resolved_at LIMIT 1000', [Math.max(0, now - RESOLVED_RETENTION_MS)]);
    return result.affectedRows;
  }
}
