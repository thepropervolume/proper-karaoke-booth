import type { Pool, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import type { PushRegistration } from '../domain/background-alerts';
import type { BackgroundPushStore, PushEvent, PushRecipient } from './background-alerts';
import { accountPushHash, pushConsentOwner, sha256 } from './push-identifiers';

type Device = RowDataPacket & { installationHash: string; tokenHash: string; deviceToken: string; platform: 'ios' | 'android'; accountId: number };
const DEVICE_COLUMNS = 'd.installation_hash AS installationHash,d.token_hash AS tokenHash,d.device_token AS deviceToken,d.platform,d.account_id AS accountId';

function eligibility(event: PushEvent) {
  return event.kind === 'favorite-room'
    ? { clause: `d.favorite_rooms=1 AND JSON_CONTAINS(IF(JSON_VALID(b.data_json), b.data_json, '{}'), JSON_OBJECT('slug', ?), '$.favoriteRooms')=1`, values: [event.room.slug] }
    : { clause: `${event.kind === 'my-turn' ? 'd.my_turn' : event.kind === 'dj-alert' || event.kind === 'system' ? 'd.dj_alerts' : 'd.song_requests'}=1 AND SHA2(CONCAT(CAST('tpv-push-participant-v1:' AS BINARY), CAST(? AS BINARY), CAST(':' AS BINARY), CAST(d.account_hash AS BINARY)), 256) IN (${event.participants.map(() => '?').join(',')})`,
      values: [event.room.generation, ...event.participants] };
}
const joined = 'FROM booth_push_devices d INNER JOIN booth_account_sessions s ON s.token_hash=d.session_hash AND s.account_id=d.account_id LEFT JOIN booth_account_songbooks b ON b.account_id=d.account_id';

export class MySqlBackgroundPushStore implements BackgroundPushStore {
  private lastCleanup = 0;
  constructor(private readonly pool: Pool) {}
  async check() {
    await this.pool.execute(`SELECT ${DEVICE_COLUMNS},d.account_hash,d.favorite_rooms,d.my_turn,d.song_requests,d.dj_alerts,d.session_hash,d.updated_at FROM booth_push_devices d LIMIT 0`);
    await this.pool.execute('SELECT installation_hash,event_key,kind,expires_at FROM booth_push_receipts LIMIT 0');
    await this.pool.execute('SELECT data_json FROM booth_account_songbooks LIMIT 0');
    const [rows] = await this.pool.execute<(RowDataPacket & { tableName: string; referenced: string })[]>(`
      SELECT TABLE_NAME AS tableName,REFERENCED_TABLE_NAME AS referenced FROM INFORMATION_SCHEMA.REFERENTIAL_CONSTRAINTS
      WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME IN ('booth_push_devices','booth_push_receipts') AND DELETE_RULE='CASCADE'`);
    if (![ ['booth_push_devices','booth_accounts'], ['booth_push_devices','booth_account_sessions'], ['booth_push_receipts','booth_push_devices'] ]
      .every(([table, target]) => rows.some(row => row.tableName === table && row.referenced === target))) throw new Error('Invalid push schema.');
  }

  async register(sessionHash: string, registration: PushRegistration, now: number): Promise<boolean> {
    const [owner] = await this.pool.execute<(RowDataPacket & { accountId: number })[]>(
      'SELECT account_id AS accountId FROM booth_account_sessions WHERE token_hash=? AND expires_at>?', [sessionHash, now]);
    if (!owner[0]) return false;
    const accountId = owner[0].accountId;
    if (registration.ownerKey !== pushConsentOwner(sha256('tpv-cohost-account-v1:' + accountId))) return false;
    const connection = await this.pool.getConnection();
    try {
      await connection.beginTransaction();
      const [accounts] = await connection.execute<RowDataPacket[]>('SELECT id FROM booth_accounts WHERE id=? FOR UPDATE', [accountId]);
      if (!accounts.length) { await connection.rollback(); return false; }
      const [sessions] = await connection.execute<(RowDataPacket & { accountId: number })[]>(
        'SELECT account_id AS accountId FROM booth_account_sessions WHERE token_hash=? AND account_id=? AND expires_at>? FOR UPDATE', [sessionHash, accountId, Date.now()]);
      if (!sessions[0]) { await connection.rollback(); return false; }
      const installation = sha256(registration.installationId), tokenHash = sha256(registration.platform + ':' + registration.deviceToken);
      // The token may rotate or be reissued to the same installation. A current
      // token is associated with one installation and one authenticated session.
      const [existing] = await connection.execute<(RowDataPacket & { installationHash: string; accountId: number; tokenHash: string })[]>(
        'SELECT installation_hash AS installationHash,account_id AS accountId,token_hash AS tokenHash FROM booth_push_devices WHERE installation_hash=? OR token_hash=? FOR UPDATE',
        [installation, tokenHash]);
      const current = existing.find(row => row.installationHash === installation);
      if (!current || current.accountId !== accountId) {
        await connection.execute('DELETE FROM booth_push_devices WHERE installation_hash=? OR token_hash=?', [installation, tokenHash]);
        const [count] = await connection.execute<(RowDataPacket & { total: number })[]>(
          'SELECT COUNT(*) AS total FROM booth_push_devices WHERE account_id=?', [accountId]);
        if (Number(count[0].total) >= 8) { await connection.rollback(); return false; }
        await connection.execute(`INSERT INTO booth_push_devices (installation_hash,token_hash,account_id,session_hash,account_hash,platform,device_token,favorite_rooms,my_turn,song_requests,dj_alerts,updated_at)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, [installation, tokenHash, accountId, sessionHash, accountPushHash(accountId),
          registration.platform, registration.deviceToken, registration.favoriteRooms, registration.myTurn, registration.songRequests === true, registration.djAlerts === true, now]);
      } else {
        await connection.execute('DELETE FROM booth_push_devices WHERE token_hash=? AND installation_hash<>?', [tokenHash, installation]);
        await connection.execute(`UPDATE booth_push_devices SET token_hash=?,session_hash=?,platform=?,device_token=?,favorite_rooms=?,my_turn=?,song_requests=?,dj_alerts=?,updated_at=?
          WHERE installation_hash=? AND account_id=?`, [tokenHash, sessionHash, registration.platform, registration.deviceToken,
          registration.favoriteRooms, registration.myTurn, registration.songRequests === true, registration.djAlerts === true, now, installation, accountId]);
      }
      await connection.commit(); return true;
    } catch (error) { await connection.rollback(); throw error; }
    finally { connection.release(); }
  }

  async unregister(sessionHash: string, installationId: string): Promise<void> {
    const installation = sha256(installationId);
    await this.pool.execute('DELETE FROM booth_push_devices WHERE session_hash=? AND installation_hash=?', [sessionHash, installation]);
  }

  async recipients(event: PushEvent, after: string, now: number): Promise<string[]> {
    if (event.kind !== 'favorite-room' && !event.participants.length) return [];
    if (now - this.lastCleanup > 60_000) {
      this.lastCleanup = now;
      await this.pool.execute('DELETE FROM booth_push_receipts WHERE expires_at<=? LIMIT 1000', [now]);
      await this.pool.execute('DELETE FROM booth_push_devices WHERE updated_at<=? OR session_hash IN (SELECT token_hash FROM booth_account_sessions WHERE expires_at<=?) LIMIT 100', [now - 30 * 24 * 60 * 60_000, now]);
    }
    const match = eligibility(event);
    const [rows] = await this.pool.execute<(RowDataPacket & { installationHash: string })[]>(`
      SELECT d.installation_hash AS installationHash ${joined}
      WHERE s.expires_at>? AND d.updated_at>? AND d.installation_hash>? AND ${match.clause}
      ORDER BY d.installation_hash LIMIT 128`, [now, now - 30 * 24 * 60 * 60_000, after, ...match.values]);
    return rows.map(row => row.installationHash);
  }

  async claim(installationHash: string, event: PushEvent, now: number): Promise<PushRecipient | null> {
    const match = eligibility(event);
    const connection = await this.pool.getConnection();
    try {
      await connection.beginTransaction();
      // Recheck the active account, consent and favorite-room membership before obtaining a device token.
      const [rows] = await connection.execute<Device[]>(`SELECT ${DEVICE_COLUMNS} ${joined}
        WHERE d.installation_hash=? AND s.expires_at>? AND d.updated_at>? AND ${match.clause} FOR UPDATE`,
        [installationHash, now, now - 30 * 24 * 60 * 60_000, ...match.values]);
      if (!rows[0]) { await connection.rollback(); return null; }
      if (event.kind === 'my-turn') {
        const [recent] = await connection.execute<RowDataPacket[]>('SELECT event_key FROM booth_push_receipts WHERE installation_hash=? AND kind=? AND expires_at>? LIMIT 1',
          [installationHash, event.kind, now + 24 * 60 * 60_000 - 20_000]);
        if (recent.length) { await connection.rollback(); return null; }
      }
      await connection.execute('INSERT INTO booth_push_receipts (installation_hash,event_key,kind,expires_at) VALUES (?,?,?,?)',
        [installationHash, event.eventKey, event.kind, now + 24 * 60 * 60_000]);
      await connection.commit();
      const { accountId, ...device } = rows[0];
      return { ...device, kind: event.kind, eventKey: event.eventKey, ownerKey: sha256('tpv-private-songbook-owner-v1:' + accountId) };
    } catch (error) {
      await connection.rollback();
      if (error && typeof error === 'object' && 'code' in error && error.code === 'ER_DUP_ENTRY') return null;
      throw error;
    } finally { connection.release(); }
  }
  async stillEligible(installationHash: string, tokenHash: string, event: PushEvent, now: number): Promise<boolean> {
    const match = eligibility(event);
    const [rows] = await this.pool.execute<RowDataPacket[]>(`SELECT 1 ${joined}
      WHERE d.installation_hash=? AND d.token_hash=? AND s.expires_at>? AND d.updated_at>? AND ${match.clause} LIMIT 1`,
      [installationHash, tokenHash, now, now - 30 * 24 * 60 * 60_000, ...match.values]);
    return !!rows.length;
  }
  async discard(installationHash: string, tokenHash: string): Promise<void> {
    await this.pool.execute('DELETE FROM booth_push_devices WHERE installation_hash=? AND token_hash=?', [installationHash, tokenHash]);
  }
}
