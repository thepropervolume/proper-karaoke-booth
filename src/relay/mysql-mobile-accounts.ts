import type { Pool, PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import type { SingerProfileDetails } from '../domain/singer-profile-details';
import { isUnverifiedBoothPassword, SITE_ONLY_PASSWORD } from './mobile-accounts';
import type { AccountLink, AccountSession, AccountStore, BoothAccount, SingerProfileChanges } from './mobile-accounts';
import type { VerifiedSiteAccount } from './site-account-proof';
import type { SingerSongbook, SongbookSaveResult } from '../domain/singer-songbook';
import { advanceSongbook, publicSongbookProfile, readStoredSongbook, songbookReceipt, type StoredSongbookRow } from './songbook';
import { checkAccountUsernames } from './mysql-account-usernames';
import { canonicalAccountUsername } from '../domain/account-username';

type AccountRow = RowDataPacket & BoothAccount;
type LinkRow = RowDataPacket & AccountLink;
const ACCOUNT_COLUMNS = 'a.id,a.email,a.name,a.password_hash AS passwordHash';
const LINK_COLUMNS = 'email,kind AS type,name,password_hash AS passwordHash,account_id AS accountId,expires_at AS expires';
const SONGBOOK_COLUMNS = 's.revision,s.data_json AS dataJson,s.public_slug AS publicSlug,s.operations_json AS operationsJson';
type SongbookRow = RowDataPacket & StoredSongbookRow;

export class MySqlMobileAccountStore implements AccountStore {
  songbookEnabled = false;
  usernamesEnabled = false;
  constructor(private readonly pool: Pool) {}

  async check(): Promise<void> {
    await this.pool.execute(`SELECT ${ACCOUNT_COLUMNS} FROM booth_accounts a LIMIT 0`);
    await this.pool.execute(`SELECT ${LINK_COLUMNS},token_hash FROM booth_account_links LIMIT 0`);
    await this.pool.execute('SELECT token_hash,account_id,expires_at FROM booth_account_sessions LIMIT 0');
    await this.pool.execute('SELECT account_id,pronouns,bio,avatar FROM booth_account_profiles LIMIT 0');
    // An older or not-yet-migrated account database must continue to serve existing account features.
    this.songbookEnabled = await this.checkSongbook().catch(() => false);
    this.usernamesEnabled = await checkAccountUsernames(this.pool).catch(() => false);
  }

  private async checkSongbook(): Promise<boolean> {
    await this.pool.execute(`SELECT s.account_id,${SONGBOOK_COLUMNS} FROM booth_account_songbooks s LIMIT 0`);
    const [indices] = await this.pool.execute<(RowDataPacket & { indexName: string; columnName: string })[]>(`
      SELECT INDEX_NAME AS indexName,MAX(COLUMN_NAME) AS columnName FROM INFORMATION_SCHEMA.STATISTICS
      WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='booth_account_songbooks' AND NON_UNIQUE=0
      GROUP BY INDEX_NAME HAVING COUNT(*)=1 AND MAX(SUB_PART) IS NULL`);
    const [cascade] = await this.pool.execute<RowDataPacket[]>(`
      SELECT k.CONSTRAINT_NAME FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE k
      INNER JOIN INFORMATION_SCHEMA.REFERENTIAL_CONSTRAINTS r ON r.CONSTRAINT_SCHEMA=k.CONSTRAINT_SCHEMA
      AND r.CONSTRAINT_NAME=k.CONSTRAINT_NAME AND r.TABLE_NAME=k.TABLE_NAME
      WHERE k.TABLE_SCHEMA=DATABASE() AND k.TABLE_NAME='booth_account_songbooks' AND k.COLUMN_NAME='account_id'
      AND k.REFERENCED_TABLE_SCHEMA=DATABASE() AND k.REFERENCED_TABLE_NAME='booth_accounts'
      AND k.REFERENCED_COLUMN_NAME='id' AND r.DELETE_RULE='CASCADE'`);
    return indices.some(row => row.indexName === 'PRIMARY' && row.columnName === 'account_id') &&
      indices.some(row => row.columnName === 'public_slug') && cascade.length === 1;
  }

  async checkSite(): Promise<void> {
    await this.pool.execute('SELECT site_subject,account_id FROM booth_site_identities LIMIT 0');
    await this.pool.execute('SELECT nonce_hash,expires_at FROM booth_site_codes LIMIT 0');
  }

  async profileDetails(accountId: number): Promise<SingerProfileDetails | null> {
    const [rows] = await this.pool.execute<(RowDataPacket & SingerProfileDetails)[]>(
      'SELECT pronouns,bio,avatar FROM booth_account_profiles WHERE account_id=?', [accountId]);
    const row = rows[0];
    return row ? { pronouns: row.pronouns, bio: row.bio, avatar: row.avatar } : null;
  }

  async saveProfileDetails(accountId: number, details: SingerProfileDetails): Promise<void> {
    await this.pool.execute(`INSERT INTO booth_account_profiles (account_id,pronouns,bio,avatar) VALUES (?,?,?,?)
      ON DUPLICATE KEY UPDATE pronouns=?,bio=?,avatar=?`,
      [accountId, details.pronouns, details.bio, details.avatar, details.pronouns, details.bio, details.avatar]);
  }

  async saveProfileChanges(accountId: number, changes: SingerProfileChanges): Promise<void> {
    const bio = changes.bio ?? '', avatar = changes.avatar ?? null;
    // Let MySQL merge concurrent changes to different fields on the same profile row.
    // The write flag distinguishes clearing an avatar from leaving it untouched.
    await this.pool.execute(`INSERT INTO booth_account_profiles (account_id,pronouns,bio,avatar) VALUES (?,'',?,?)
      ON DUPLICATE KEY UPDATE bio=IF(?,?,bio),avatar=IF(?,?,avatar)`,
      [accountId, bio, avatar, changes.bio !== undefined, bio, changes.avatar !== undefined, avatar]);
  }

  async getSongbook(accountId: number) {
    const [rows] = await this.pool.execute<SongbookRow[]>(
      `SELECT ${SONGBOOK_COLUMNS} FROM booth_account_songbooks s WHERE s.account_id=?`, [accountId]);
    return songbookReceipt(readStoredSongbook(rows[0]));
  }

  async saveSongbook(tokenHash: string, expectedRevision: number, data: SingerSongbook, operationId: string, now: () => number): Promise<SongbookSaveResult> {
    const owner = await this.session(tokenHash, now());
    if (!owner) return { kind: 'unauthorized' };
    const connection = await this.pool.getConnection();
    try {
      await connection.beginTransaction();
      // Serialize first writes, updates, and account deletion on the same existing account row.
      // Recheck authorization under that lock so a concurrent logout/reset/delete cannot authorize a late save.
      const [accounts] = await connection.execute<RowDataPacket[]>('SELECT id FROM booth_accounts WHERE id=? FOR UPDATE', [owner.id]);
      const [sessions] = await connection.execute<(RowDataPacket & { expiresAt: number })[]>(
        'SELECT expires_at AS expiresAt FROM booth_account_sessions WHERE token_hash=? AND account_id=? FOR UPDATE',
        [tokenHash, owner.id]);
      if (!accounts.length || !sessions[0] || sessions[0].expiresAt <= now()) {
        await connection.rollback();
        return { kind: 'unauthorized' };
      }
      const [rows] = await connection.execute<SongbookRow[]>(
        `SELECT ${SONGBOOK_COLUMNS} FROM booth_account_songbooks s WHERE s.account_id=? FOR UPDATE`, [owner.id]);
      const current = readStoredSongbook(rows[0]);
      if (current.operations.includes(operationId) || current.revision !== expectedRevision) {
        await connection.commit();
        return { kind: current.operations.includes(operationId) ? 'saved' : 'conflict', songbook: songbookReceipt(current) };
      }
      const next = advanceSongbook(current, data, operationId);
      const dataJson = JSON.stringify(next.data), operationsJson = JSON.stringify(next.operations);
      // The account lock covers first creation. Explicitly scope any update by account ID,
      // so a conflicting public slug aborts the write instead of updating the wrong row.
      if (rows.length) {
        await connection.execute(`UPDATE booth_account_songbooks SET revision=?,data_json=?,public_slug=?,operations_json=? WHERE account_id=?`,
          [next.revision, dataJson, next.publicSlug, operationsJson, owner.id]);
      } else {
        await connection.execute(`INSERT INTO booth_account_songbooks (account_id,revision,data_json,public_slug,operations_json) VALUES (?,?,?,?,?)`,
          [owner.id, next.revision, dataJson, next.publicSlug, operationsJson]);
      }
      await connection.commit();
      return { kind: 'saved', songbook: songbookReceipt(next) };
    } catch (error) {
      try { await connection.rollback(); }
      catch { connection.destroy(); }
      throw error;
    } finally {
      connection.release();
    }
  }

  async publicSongbook(slug: string) {
    // One read of the current publication state makes old links stop working on unpublish or account deletion.
    const [rows] = await this.pool.execute<(SongbookRow & { name: string; bio: string | null; avatar: string | null })[]>(
      `SELECT ${SONGBOOK_COLUMNS},a.name,p.bio,p.avatar FROM booth_account_songbooks s INNER JOIN booth_accounts a ON s.account_id=a.id
      LEFT JOIN booth_account_profiles p ON a.id=p.account_id WHERE s.public_slug=?`, [slug]);
    const row = rows[0];
    return row?.publicSlug === slug ? publicSongbookProfile(readStoredSongbook(row), row.name, row.bio ?? '', row.avatar) : null;
  }

  async account(email: string): Promise<BoothAccount | null> {
    const [rows] = await this.pool.execute<AccountRow[]>(`SELECT ${ACCOUNT_COLUMNS} FROM booth_accounts a WHERE a.email=?`, [email]);
    return rows[0] ?? null;
  }

  async accountByUsername(username: string): Promise<BoothAccount | null> {
    if (!this.usernamesEnabled || canonicalAccountUsername(username) !== username) return null;
    const [rows] = await this.pool.execute<AccountRow[]>(`SELECT ${ACCOUNT_COLUMNS} FROM booth_account_usernames u
      INNER JOIN booth_accounts a ON a.id=u.account_id WHERE u.username=?`, [username]);
    return rows[0] ?? null;
  }

  async username(accountId: number): Promise<string | null> {
    if (!this.usernamesEnabled) return null;
    const [rows] = await this.pool.execute<(RowDataPacket & { username: string })[]>(
      'SELECT username FROM booth_account_usernames WHERE account_id=?', [accountId]);
    return rows[0]?.username ?? null;
  }

  async saveUsername(tokenHash: string, username: string | null, now: () => number): Promise<'saved' | 'taken' | 'unauthorized'> {
    if (username !== null && canonicalAccountUsername(username) !== username) throw new Error('Invalid canonical username.');
    const owner = await this.session(tokenHash, now());
    if (!owner) return 'unauthorized';
    const connection = await this.pool.getConnection();
    try {
      await connection.beginTransaction();
      const [accounts] = await connection.execute<RowDataPacket[]>('SELECT id FROM booth_accounts WHERE id=? FOR UPDATE', [owner.id]);
      const [sessions] = await connection.execute<(RowDataPacket & { expiresAt: number })[]>(
        'SELECT expires_at AS expiresAt FROM booth_account_sessions WHERE token_hash=? AND account_id=? FOR UPDATE',
        [tokenHash, owner.id]);
      if (!accounts.length || !sessions[0] || sessions[0].expiresAt <= now()) {
        await connection.rollback();
        return 'unauthorized';
      }
      if (username === null) {
        await connection.execute('DELETE FROM booth_account_usernames WHERE account_id=?', [owner.id]);
      } else {
        // Never use ON DUPLICATE KEY UPDATE here: the conflicting unique
        // username could belong to a different account.
        const [existing] = await connection.execute<RowDataPacket[]>('SELECT account_id FROM booth_account_usernames WHERE account_id=? FOR UPDATE', [owner.id]);
        if (existing.length) await connection.execute('UPDATE booth_account_usernames SET username=? WHERE account_id=?', [username, owner.id]);
        else await connection.execute('INSERT INTO booth_account_usernames (account_id,username) VALUES (?,?)', [owner.id, username]);
      }
      await connection.commit();
      return 'saved';
    } catch (error) {
      try { await connection.rollback(); } catch { connection.destroy(); }
      if (error && typeof error === 'object' && 'code' in error && error.code === 'ER_DUP_ENTRY') return 'taken';
      throw error;
    } finally { connection.release(); }
  }

  async session(tokenHash: string, now: number): Promise<BoothAccount | null> {
    const [rows] = await this.pool.execute<AccountRow[]>(`SELECT ${ACCOUNT_COLUMNS} FROM booth_account_sessions s
      INNER JOIN booth_accounts a ON a.id=s.account_id WHERE s.token_hash=? AND s.expires_at>?`, [tokenHash, now]);
    return rows[0] ?? null;
  }

  async saveName(tokenHash: string, name: string, now: number): Promise<BoothAccount | null> {
    await this.pool.execute(`UPDATE booth_accounts a
      INNER JOIN booth_account_sessions s ON a.id=s.account_id
      SET a.name=? WHERE s.token_hash=? AND s.expires_at>?`, [name, tokenHash, now]);
    return this.session(tokenHash, now);
  }

  async issueFromSession(authorizerHash: string, session: AccountSession, now: number): Promise<BoothAccount | null> {
    try {
      const [result] = await this.pool.execute<ResultSetHeader>(`INSERT INTO booth_account_sessions (token_hash,account_id,expires_at)
        SELECT ?,account_id,? FROM booth_account_sessions WHERE token_hash=? AND expires_at>?`,
        [session.tokenHash, session.expires, authorizerHash, now]);
      if (result.affectedRows !== 1) return null;
    } catch (error) {
      if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'ER_DUP_ENTRY') throw error;
      // A lost enrollment reply can be retried with the same device key.
      const [authorizer, issued] = await Promise.all([this.session(authorizerHash, now), this.session(session.tokenHash, now)]);
      return authorizer?.id === issued?.id ? issued : null;
    }
    return this.session(session.tokenHash, now);
  }

  async addSession(account: BoothAccount, session: AccountSession, now: number): Promise<boolean> {
    await this.pool.execute('DELETE FROM booth_account_sessions WHERE expires_at<=? LIMIT 100', [now]);
    // The verifier comparison prevents an old password from minting a session after a concurrent reset.
    const [result] = await this.pool.execute<ResultSetHeader>(`INSERT INTO booth_account_sessions (token_hash,account_id,expires_at)
      SELECT ?,id,? FROM booth_accounts WHERE id=? AND password_hash=?`, [session.tokenHash, session.expires, account.id, account.passwordHash]);
    return result.affectedRows === 1;
  }

  async registerPassword(profile: Omit<BoothAccount, 'id'>, session: AccountSession): Promise<BoothAccount | null> {
    const connection = await this.pool.getConnection();
    try {
      await connection.beginTransaction();
      const [account] = await connection.execute<ResultSetHeader>(
        'INSERT INTO booth_accounts (email,name,password_hash) VALUES (?,?,?)', [profile.email, profile.name, profile.passwordHash]);
      await connection.execute('INSERT INTO booth_account_sessions (token_hash,account_id,expires_at) VALUES (?,?,?)',
        [session.tokenHash, account.insertId, session.expires]);
      await connection.commit();
      return { id: account.insertId, ...profile };
    } catch (error) {
      try { await connection.rollback(); }
      catch { connection.destroy(); }
      if (error && typeof error === 'object' && 'code' in error && error.code === 'ER_DUP_ENTRY') return null;
      throw error;
    } finally {
      connection.release();
    }
  }

  async removeSession(tokenHash: string): Promise<void> {
    await this.pool.execute('DELETE FROM booth_account_sessions WHERE token_hash=?', [tokenHash]);
  }

  async deleteAccount(tokenHash: string, now: () => number): Promise<boolean> {
    const owner = await this.session(tokenHash, now());
    if (!owner) return false;
    const connection = await this.pool.getConnection();
    try {
      await connection.beginTransaction();
      // Link redemption also locks the link before the account. Lock the email
      // range to cover unclaimed registration links with no account foreign key.
      await connection.execute('SELECT token_hash FROM booth_account_links WHERE email=? FOR UPDATE', [owner.email]);
      const [accounts] = await connection.execute<RowDataPacket[]>(
        'SELECT id FROM booth_accounts WHERE id=? AND email=? FOR UPDATE', [owner.id, owner.email]);
      const [sessions] = await connection.execute<(RowDataPacket & { expiresAt: number })[]>(
        'SELECT expires_at AS expiresAt FROM booth_account_sessions WHERE token_hash=? AND account_id=? FOR UPDATE',
        [tokenHash, owner.id]);
      if (!accounts.length || !sessions[0] || sessions[0].expiresAt <= now()) {
        await connection.rollback();
        return false;
      }
      await connection.execute('DELETE FROM booth_account_links WHERE email=? AND account_id IS NULL', [owner.email]);
      // Foreign keys remove the account's links, sessions, profile and site linkage.
      await connection.execute('DELETE FROM booth_accounts WHERE id=?', [owner.id]);
      await connection.commit();
      return true;
    } catch (error) {
      try { await connection.rollback(); }
      catch { connection.destroy(); }
      throw error;
    } finally {
      connection.release();
    }
  }

  async addLink(tokenHash: string, link: AccountLink, now: number): Promise<void> {
    await this.pool.execute('DELETE FROM booth_account_links WHERE expires_at<=? LIMIT 100', [now]);
    await this.pool.execute(`INSERT INTO booth_account_links (token_hash,email,kind,name,password_hash,account_id,expires_at)
      VALUES (?,?,?,?,?,?,?)`, [tokenHash, link.email, link.type, link.name, link.passwordHash, link.accountId, link.expires]);
  }

  async removeLink(tokenHash: string): Promise<void> {
    await this.pool.execute('DELETE FROM booth_account_links WHERE token_hash=?', [tokenHash]);
  }

  async link(tokenHash: string, now: number): Promise<AccountLink | null> {
    const [rows] = await this.pool.execute<LinkRow[]>(`SELECT ${LINK_COLUMNS} FROM booth_account_links WHERE token_hash=? AND expires_at>?`, [tokenHash, now]);
    return rows[0] ?? null;
  }

  async redeem(tokenHash: string, proof: AccountLink, updatedPassword: string | null, session: AccountSession, now: number): Promise<BoothAccount | null> {
    const connection = await this.pool.getConnection();
    try {
      await connection.beginTransaction();
      const [links] = await connection.execute<LinkRow[]>(`SELECT ${LINK_COLUMNS}
        FROM booth_account_links WHERE token_hash=? AND expires_at>? FOR UPDATE`, [tokenHash, now]);
      const link = links[0];
      if (!link || link.type !== proof.type || link.passwordHash !== proof.passwordHash) {
        await connection.rollback();
        return null;
      }
      const account = await this.claim(connection, link, updatedPassword);
      if (!account) {
        await connection.rollback();
        return null;
      }
      if (link.type === 'reset') {
        await connection.execute('DELETE FROM booth_account_sessions WHERE account_id=?', [account.id]);
        await connection.execute('DELETE FROM booth_account_links WHERE email=?', [link.email]);
      } else if (link.type === 'register') {
        await connection.execute('DELETE FROM booth_account_links WHERE email=? AND kind=\'register\'', [link.email]);
      } else {
        await connection.execute('DELETE FROM booth_account_links WHERE token_hash=?', [tokenHash]);
      }
      await connection.execute('INSERT INTO booth_account_sessions (token_hash,account_id,expires_at) VALUES (?,?,?)',
        [session.tokenHash, account.id, session.expires]);
      await connection.commit();
      return account;
    } catch (error) {
      try { await connection.rollback(); }
      catch { connection.destroy(); }
      if (error && typeof error === 'object' && 'code' in error && error.code === 'ER_DUP_ENTRY') return null;
      throw error;
    } finally {
      connection.release();
    }
  }

  async redeemSite(identity: VerifiedSiteAccount, session: AccountSession, now: number): Promise<BoothAccount | null> {
    if (identity.expiresAt <= now) return null;
    // Expiry cleanup does not hold an index-range lock across new nonce claims.
    await this.pool.execute('DELETE FROM booth_site_codes WHERE expires_at<=? LIMIT 100', [now]);
    const connection = await this.pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.execute('INSERT INTO booth_site_codes (nonce_hash,expires_at) VALUES (?,?)', [identity.nonceHash, identity.expiresAt]);
      const [mapped] = await connection.execute<AccountRow[]>(`SELECT ${ACCOUNT_COLUMNS} FROM booth_site_identities i
        INNER JOIN booth_accounts a ON a.id=i.account_id WHERE i.site_subject=? FOR UPDATE`, [identity.subject]);
      const account = mapped[0] ?? await this.linkSiteIdentity(connection, identity);
      if (!account || account.email !== identity.email || isUnverifiedBoothPassword(account.passwordHash)) {
        await connection.rollback();
        return null;
      }
      await connection.execute('INSERT INTO booth_account_sessions (token_hash,account_id,expires_at) VALUES (?,?,?)',
        [session.tokenHash, account.id, session.expires]);
      await connection.commit();
      return account;
    } catch (error) {
      try { await connection.rollback(); }
      catch { connection.destroy(); }
      if (error && typeof error === 'object' && 'code' in error && error.code === 'ER_DUP_ENTRY') return null;
      throw error;
    } finally {
      connection.release();
    }
  }

  private async linkSiteIdentity(connection: PoolConnection, identity: VerifiedSiteAccount): Promise<BoothAccount | null> {
    const [existing] = await connection.execute<AccountRow[]>(
      `SELECT ${ACCOUNT_COLUMNS} FROM booth_accounts a WHERE a.email=? FOR UPDATE`, [identity.email]);
    let account: BoothAccount = existing[0];
    // An email typed at Booth signup is not authority to link a website account.
    if (account && isUnverifiedBoothPassword(account.passwordHash)) return null;
    if (!account) {
      const [result] = await connection.execute<ResultSetHeader>(
        'INSERT INTO booth_accounts (email,name,password_hash) VALUES (?,?,?)', [identity.email, identity.name, SITE_ONLY_PASSWORD]);
      account = { id: result.insertId, email: identity.email, name: identity.name, passwordHash: SITE_ONLY_PASSWORD };
    }
    // Both columns are unique. An email with another mapped identity cannot
    // be reassigned and an existing identity cannot be moved by changing email.
    await connection.execute('INSERT INTO booth_site_identities (site_subject,account_id) VALUES (?,?)', [identity.subject, account.id]);
    return account;
  }

  private async claim(connection: PoolConnection, link: AccountLink, updatedPassword: string | null): Promise<BoothAccount | null> {
    if (link.type === 'register') {
      if (!link.name || !link.passwordHash) return null;
      const [result] = await connection.execute<ResultSetHeader>('INSERT INTO booth_accounts (email,name,password_hash) VALUES (?,?,?)',
        [link.email, link.name, link.passwordHash]);
      return { id: result.insertId, email: link.email, name: link.name, passwordHash: link.passwordHash };
    }
    const [accounts] = await connection.execute<AccountRow[]>(`SELECT ${ACCOUNT_COLUMNS} FROM booth_accounts a WHERE a.id=? AND a.email=? FOR UPDATE`,
      [link.accountId, link.email]);
    const account = accounts[0];
    if (!account || isUnverifiedBoothPassword(account.passwordHash)) return null;
    if (link.type === 'reset') {
      if (!updatedPassword) return null;
      await connection.execute('UPDATE booth_accounts SET password_hash=? WHERE id=?', [updatedPassword, account.id]);
      account.passwordHash = updatedPassword;
    }
    return account;
  }
}
