import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { test } from 'node:test';
import { createPool, type RowDataPacket } from 'mysql2/promise';
import { SITE_ONLY_PASSWORD } from '../../src/relay/mobile-accounts';
import { MySqlMobileAccountStore } from '../../src/relay/mysql-mobile-accounts';
import { EMPTY_SONGBOOK, type SingerSongbook } from '../../src/domain/singer-songbook';
import { MySqlPublicProfileSafety } from '../../src/relay/public-profile-safety';
import { PUBLIC_PROFILE_RULES_VERSION } from '../../src/domain/public-profile-safety';

const socketPath = process.env.TPV_SITE_MYSQL_TEST_SOCKET;
const database = process.env.TPV_SITE_MYSQL_TEST_DATABASE;
const enabled = !!socketPath && isAbsolute(socketPath) && !!database && /^tpv_site_test_[a-zA-Z0-9_]+$/.test(database);
const hash = () => createHash('sha256').update(randomBytes(32)).digest('hex');

test('MySQL binds a website identity and spends its code atomically', { skip: !enabled, timeout: 30_000 }, async () => {
  const pool = createPool({ socketPath, database, user: 'root', connectionLimit: 4, multipleStatements: false });
  try {
    const [identity] = await pool.query<(RowDataPacket & { db: string; user: string })[]>('SELECT DATABASE() AS db,CURRENT_USER() AS user');
    assert.equal(identity[0].db, database);
    assert.match(identity[0].db, /^tpv_site_test_/);
    assert.match(identity[0].user, /^root@/);
    const [tables] = await pool.query<RowDataPacket[]>('SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA=DATABASE()');
    assert.equal(tables.length, 0, 'Use an empty disposable MySQL database.');
    for (const schema of ['booth-accounts.sql', 'booth-site-identity.sql']) {
      const sql = await readFile(new URL('../../deploy/queue-relay/' + schema, import.meta.url), 'utf8');
      for (const statement of sql.split(';').map(row => row.trim()).filter(Boolean)) await pool.query(statement);
    }
    const store = new MySqlMobileAccountStore(pool);
    await store.check();
    assert.equal(store.songbookEnabled, true);
    await store.checkSite();
    const now = Date.now();
    const email = 'new@example.test', legacy = 'legacy@example.test';
    await pool.execute('INSERT INTO booth_accounts (email,name,password_hash) VALUES (?,?,?)', [legacy, 'Legacy Singer', 'legacy-verifier']);
    const claims = { subject: '31', email, name: 'Website Singer', nonceHash: hash(), expiresAt: now + 60_000 };
    const session = { tokenHash: hash(), expires: now + 10_000 };
    const [first, second] = await Promise.allSettled([
      store.redeemSite(claims, session, now), store.redeemSite(claims, { ...session, tokenHash: hash() }, now),
    ]);
    assert.equal(first.status, 'fulfilled');
    assert.equal(second.status, 'fulfilled');
    if (first.status !== 'fulfilled' || second.status !== 'fulfilled') throw new Error('Unexpected database error.');
    assert.equal([first.value, second.value].filter(Boolean).length, 1);
    assert.equal((await store.account(email))?.passwordHash, SITE_ONLY_PASSWORD);
    const next = (overrides = {}) => store.redeemSite({ ...claims, nonceHash: hash(), ...overrides }, { ...session, tokenHash: hash() }, now);
    assert.equal(await next({ subject: '32' }), null, 'Another website subject cannot claim a linked Booth email.');
    assert.equal(await next({ email: legacy }), null, 'An existing subject cannot move to another email.');
    assert.equal(await next({ expiresAt: now }), null);
    const linked = await next({ subject: '32', email: legacy });
    assert.equal(linked?.id, (await store.account(legacy))?.id);
    assert.equal(linked?.passwordHash, 'legacy-verifier');
    assert.equal((await next())?.id, (await store.account(email))?.id);

    const owner = await store.account(email);
    assert.ok(owner);
    assert.ok(linked);
    const ownerSession = { ...session, tokenHash: hash() }, secondSession = { ...session, tokenHash: hash() };
    await store.addSession(owner, ownerSession, now);
    await store.addSession(owner, secondSession, now);
    const details = { pronouns: '', bio: 'Test description', avatar: null };
    await store.saveProfileDetails(owner.id, details);
    await store.saveProfileDetails(linked.id, details);
    const openData: SingerSongbook = { ...EMPTY_SONGBOOK, favoriteArtists: ['Example artist'],
      spotifyArtists: [{ id: 'a'.repeat(22), name: 'Legacy private artist' }],
      visibility: { publicProfile: true, artists: true, history: false, playlists: [] } };
    const firstOperation = randomUUID(), competingOperation = randomUUID();
    const concurrent = await Promise.all([
      store.saveSongbook(ownerSession.tokenHash, 0, openData, firstOperation, () => now),
      store.saveSongbook(secondSession.tokenHash, 0, openData, competingOperation, () => now),
    ]);
    assert.equal(concurrent.filter(value => value.kind === 'saved').length, 1);
    assert.equal(concurrent.filter(value => value.kind === 'conflict').length, 1);
    const currentSongbook = await store.getSongbook(owner.id);
    assert.equal(currentSongbook.revision, 1);
    const readRaw = async () => {
      const [rows] = await pool.execute<(RowDataPacket & { dataJson: string; operationsJson: string })[]>(
        'SELECT data_json AS dataJson,operations_json AS operationsJson FROM booth_account_songbooks WHERE account_id=?', [owner.id]);
      return rows[0];
    };
    assert.deepEqual(currentSongbook.data.spotifyArtists, []);
    const written = await readRaw();
    assert.deepEqual(JSON.parse(written.dataJson).spotifyArtists, []);
    // Simulate a valid row written by the old deployed Songbook implementation.
    await pool.execute('UPDATE booth_account_songbooks SET data_json=? WHERE account_id=?', [JSON.stringify(openData), owner.id]);
    assert.deepEqual(await store.getSongbook(owner.id), currentSongbook);
    const schema = await readFile(new URL('../../deploy/queue-relay/booth-accounts.sql', import.meta.url), 'utf8');
    for (let run = 0; run < 2; run++)
      for (const statement of schema.split(';').map(row => row.trim()).filter(Boolean)) await pool.query(statement);
    const migrated = await readRaw();
    assert.deepEqual(JSON.parse(migrated.dataJson), currentSongbook.data);
    assert.equal(migrated.operationsJson, written.operationsJson);
    assert.deepEqual(await store.getSongbook(owner.id), currentSongbook);
    assert.ok(currentSongbook.publicSlug);
    const publicSlug = currentSongbook.publicSlug;
    const safety = new MySqlPublicProfileSafety(pool);
    assert.equal(await safety.check(), true);
    assert.equal((await safety.status(owner.id)).publication, 'needs-consent');
    assert.equal(await safety.readPublic(publicSlug), null);
    await safety.mutate(owner.id, ownerSession.tokenHash, { action: 'consent', version: PUBLIC_PROFILE_RULES_VERSION }, () => now);
    assert.equal((await safety.status(owner.id)).publication, 'pending');
    const candidate = await safety.reviewCandidate(owner.id);
    assert.ok(candidate?.digest);
    await safety.reviewDecision(owner.id, 'approve', candidate.digest);
    assert.equal((await safety.readPublic(publicSlug, owner.id))?.ownProfile, true);
    assert.equal((await safety.readPublic(publicSlug))?.contentHash, candidate.digest);
    const viewerSession = { tokenHash: hash(), expires: now + 60_000 };
    await store.addSession(linked, viewerSession, now);
    const report = { action: 'report' as const, slug: publicSlug, contentHash: candidate.digest, requestId: randomUUID(), reason: 'spam' as const, details: 'Disposable report' };
    const returned = await safety.mutate(linked.id, viewerSession.tokenHash, report, () => now);
    assert.ok(returned.receipt);
    assert.deepEqual(await safety.mutate(linked.id, viewerSession.tokenHash, report, () => now), returned);
    assert.equal((await safety.reportEvidence(returned.receipt))?.profile.name, owner.name);
    await safety.mutate(linked.id, viewerSession.tokenHash, { action: 'block', slug: publicSlug }, () => now);
    assert.equal(await safety.readPublic(publicSlug, linked.id), null);
    assert.ok(await safety.readPublic(publicSlug), 'Anonymous public link remains accessible.');
    const blocked = (await safety.status(linked.id)).blocked[0];
    assert.ok(blocked);
    assert.deepEqual(Object.keys(blocked), ['id', 'name']);
    await safety.mutate(linked.id, viewerSession.tokenHash, { action: 'unblock', id: blocked.id }, () => now);
    assert.ok(await safety.readPublic(publicSlug, linked.id));
    assert.deepEqual(await store.publicSongbook(publicSlug), { slug: publicSlug, name: owner.name,
      bio: details.bio, favoriteArtists: ['Example artist'], history: [], playlists: [] });
    assert.equal((await store.getSongbook(linked.id)).revision, 0);
    const laterData: SingerSongbook = { ...openData, favoriteArtists: ['Changed artist'] };
    const later = await store.saveSongbook(secondSession.tokenHash, 1, laterData, randomUUID(), () => now);
    assert.equal(later.kind, 'saved');
    const winner = concurrent[0].kind === 'saved' ? firstOperation : competingOperation;
    assert.deepEqual(await store.saveSongbook(ownerSession.tokenHash, 0, openData, winner, () => now),
      { kind: 'saved', songbook: await store.getSongbook(owner.id) });
    assert.deepEqual((await store.publicSongbook(publicSlug))?.favoriteArtists, ['Changed artist']);
    assert.equal(await safety.readPublic(publicSlug), null, 'Edited public content is hidden until reviewed.');
    assert.equal((await safety.status(owner.id)).publication, 'pending');
    const updatedCandidate = await safety.reviewCandidate(owner.id);
    assert.ok(updatedCandidate?.digest);
    await assert.rejects(safety.reviewDecision(owner.id, 'approve', candidate.digest));
    await safety.reviewDecision(owner.id, 'approve', updatedCandidate.digest);
    await assert.rejects(safety.mutate(linked.id, viewerSession.tokenHash, { ...report, requestId: randomUUID() }, () => now), /PROFILE_CHANGED/);
    assert.deepEqual(await safety.mutate(linked.id, viewerSession.tokenHash, report, () => now), returned, 'Lost receipt remains replayable after edits.');
    await safety.mutate(linked.id, viewerSession.tokenHash, { action: 'block', slug: publicSlug }, () => now);
    await safety.reviewDecision(owner.id, 'suspend');
    assert.equal(await safety.readPublic(publicSlug), null);
    assert.equal((await store.saveSongbook(ownerSession.tokenHash, 2, EMPTY_SONGBOOK, randomUUID(), () => now)).kind, 'saved');
    assert.equal(await store.publicSongbook(publicSlug), null);
    assert.equal((await store.saveSongbook(ownerSession.tokenHash, 3, laterData, randomUUID(), () => now)).kind, 'saved');
    const republishedSlug = (await store.getSongbook(owner.id)).publicSlug;
    assert.ok(republishedSlug);
    assert.notEqual(republishedSlug, publicSlug);
    assert.equal((await safety.status(owner.id)).publication, 'suspended');
    assert.equal(await safety.readPublic(republishedSlug), null);
    await safety.reviewDecision(owner.id, 'resume');
    const newReview = await safety.reviewCandidate(owner.id);
    assert.ok(newReview?.digest);
    await safety.reviewDecision(owner.id, 'approve', newReview.digest);
    assert.ok(await safety.readPublic(republishedSlug));
    assert.equal(await safety.readPublic(republishedSlug, linked.id), null, 'Block follows canonical account across a new public link.');
    const pendingRegister = hash(), pendingReset = hash(), otherLink = hash();
    const link = { email, name: null, passwordHash: null, expires: now + 60_000 };
    await store.addLink(pendingRegister, { ...link, type: 'register', accountId: null }, now);
    await store.addLink(pendingReset, { ...link, type: 'reset', accountId: owner.id }, now);
    await store.addLink(otherLink, { ...link, email: linked.email, type: 'reset', accountId: linked.id }, now);

    let clockReads = 0;
    assert.equal(await store.deleteAccount(ownerSession.tokenHash, () => clockReads++ ? ownerSession.expires : now), false);
    assert.ok(clockReads >= 2, 'Recheck expiry after locking the session and account.');
    assert.deepEqual(await store.profileDetails(owner.id), details);
    assert.ok(await store.link(pendingRegister, now));
    assert.ok(await store.link(pendingReset, now));

    assert.equal(await store.deleteAccount(ownerSession.tokenHash, () => now), true);
    assert.equal(await store.deleteAccount(ownerSession.tokenHash, () => now), false);
    assert.equal(await store.account(email), null);
    assert.equal(await store.profileDetails(owner.id), null);
    assert.equal(await store.publicSongbook(republishedSlug), null);
    const [songbookRows] = await pool.execute<RowDataPacket[]>('SELECT account_id FROM booth_account_songbooks WHERE account_id=?', [owner.id]);
    assert.equal(songbookRows.length, 0);
    assert.equal((await safety.status(linked.id)).blocked.length, 0);
    assert.equal(await safety.reportEvidence(returned.receipt), null);
    assert.equal(await safety.readPublic(republishedSlug), null);
    assert.equal(await store.session(ownerSession.tokenHash, now), null);
    assert.equal(await store.session(secondSession.tokenHash, now), null);
    assert.equal(await store.link(pendingRegister, now), null);
    assert.equal(await store.link(pendingReset, now), null);
    assert.equal((await store.account(legacy))?.id, linked.id);
    assert.deepEqual(await store.profileDetails(linked.id), details);
    assert.ok(await store.link(otherLink, now));
    assert.equal(await store.redeemSite(claims, { ...session, tokenHash: hash() }, now), null,
      'Account deletion does not let a spent website assertion be reused.');
    const direct = { email: 'unverified@example.test', name: 'Booth Only', passwordHash: 'v2:synthetic-test-hash' };
    const directSession = { ...session, tokenHash: hash() };
    const created = await store.registerPassword(direct, directSession);
    assert.ok(created);
    assert.equal((await store.session(directSession.tokenHash, now))?.id, created.id);
    assert.equal((await store.saveName(directSession.tokenHash, 'New Account Name', now))?.name, 'New Account Name');
    assert.equal(await store.saveName(directSession.tokenHash, 'Expired session name', directSession.expires), null);
    const grant = { tokenHash: hash(), expires: Number.MAX_SAFE_INTEGER };
    assert.equal((await store.issueFromSession(directSession.tokenHash, grant, now))?.id, created.id);
    assert.equal((await store.issueFromSession(directSession.tokenHash, grant, now))?.id, created.id);
    const restored = { tokenHash: hash(), expires: directSession.expires + 10_000 };
    assert.equal(await store.issueFromSession(directSession.tokenHash, restored, directSession.expires), null);
    assert.equal((await store.issueFromSession(grant.tokenHash, restored, directSession.expires))?.id, created.id);
    await store.removeSession(grant.tokenHash);
    assert.equal(await store.issueFromSession(grant.tokenHash, { ...restored, tokenHash: hash() }, directSession.expires), null);
    const avatar = 'data:image/jpeg;base64,/9j/2Q==';
    await Promise.all([store.saveProfileChanges(created.id, { bio: 'First bio' }),
      store.saveProfileChanges(created.id, { avatar })]);
    assert.deepEqual(await store.profileDetails(created.id), { pronouns: '', bio: 'First bio', avatar });
    await store.saveProfileDetails(created.id, { pronouns: 'they/them', bio: 'First bio', avatar });
    await Promise.all([store.saveProfileChanges(created.id, { bio: 'New bio' }),
      store.saveProfileChanges(created.id, { avatar: null })]);
    assert.deepEqual(await store.profileDetails(created.id), { pronouns: 'they/them', bio: 'New bio', avatar: null });
    assert.equal(await store.registerPassword(direct, { ...session, tokenHash: hash() }), null);
    assert.equal(await store.registerPassword({ ...direct, email: 'rollback@example.test' }, directSession), null);
    assert.equal(await store.account('rollback@example.test'), null, 'The failed session insert rolls back the new account.');
    assert.equal(await next({ subject: '33', email: direct.email }), null, 'A matching email cannot link a password-only identity.');
    const rejoined = await next();
    assert.ok(rejoined);
    assert.notEqual(rejoined.id, owner.id, 'A new website sign-in can create a fresh Booth account.');
  } finally { await pool.end(); }
});
