import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { test } from 'node:test';
import { createPool, type Pool } from 'mysql2/promise';
import { EMPTY_SONGBOOK, type SingerSongbook } from '../../src/domain/singer-songbook';
import { PUBLIC_PROFILE_RULES_VERSION, parsePublicProfileSafetyAction } from '../../src/domain/public-profile-safety';
import { MySqlMobileAccountStore } from '../../src/relay/mysql-mobile-accounts';
import { MySqlPublicProfileSafety } from '../../src/relay/public-profile-safety';

const connectionFile = process.env.TPV_PUBLIC_SAFETY_MYSQL_TEST_CONNECTION;
const enabled = !!connectionFile && isAbsolute(connectionFile);
const token = () => createHash('sha256').update(randomUUID()).digest('hex');
test('public safety DTO forbids impersonation and pins report evidence to the visible checksum', () => {
  const report = { action: 'report', slug: 's'.repeat(43), requestId: randomUUID(), reason: 'other', details: 'Fixture', contentHash: 'a'.repeat(64) };
  assert.deepEqual(parsePublicProfileSafetyAction(report), report);
  assert.equal(parsePublicProfileSafetyAction({ ...report, reporterId: 7 }), null);
  assert.equal(parsePublicProfileSafetyAction({ ...report, contentHash: '' }), null);
  assert.equal(parsePublicProfileSafetyAction({ ...report, details: 'bad\ntext' }), null);
  assert.equal(parsePublicProfileSafetyAction({ action: 'consent', version: 'old' }), null);
});

test('isolated MySQL reviews exact content, retains report evidence and blocks canonical accounts across republishing', { skip: !enabled, timeout: 30_000 }, async () => {
  // Explicit test-only loopback server and uniquely named disposable schema.
  const config = JSON.parse(await readFile(connectionFile!, 'utf8')) as { port?: unknown; password?: unknown };
  assert.equal(typeof config.password, 'string');
  assert.ok(config.password);
  assert.ok(Number.isInteger(config.port) && (config.port as number) > 1024 && (config.port as number) < 65536);
  const opts = { host: '127.0.0.1', port: config.port as number, user: 'root', password: config.password as string, connectionLimit: 3, multipleStatements: false };
  const database = 'karabooth_public_safety_qa_' + randomUUID().replace(/-/g, '').slice(0, 12);
  const administrator = createPool(opts);
  try { await administrator.query('CREATE DATABASE ' + database); } finally { await administrator.end(); }
  const pool = createPool({ ...opts, database });
  let reviewerPool: Pool | undefined;
  try {
    for (const schema of ['booth-accounts.sql', 'booth-site-identity.sql']) {
      const sql = await readFile(new URL('../../deploy/queue-relay/' + schema, import.meta.url), 'utf8');
      for (const statement of sql.split(';').map(row => row.trim()).filter(Boolean)) await pool.query(statement);
    }
    // Match the production reviewer boundary: approved source columns are
    // readable, and only dedicated safety records are writable.
    const reviewerName = 'tpv_review_qa_' + randomUUID().replace(/-/g, '').slice(0, 12);
    const reviewerPassword = randomBytes(32).toString('hex');
    const principal = [reviewerName, '127.0.0.1'];
    await pool.query('CREATE USER ?@? IDENTIFIED BY ?', [...principal, reviewerPassword]);
    for (const grant of [
      'SELECT (id,name) ON ' + database + '.booth_accounts',
      'SELECT (account_id,bio,avatar) ON ' + database + '.booth_account_profiles',
      'SELECT (account_id,revision,data_json,public_slug,operations_json) ON ' + database + '.booth_account_songbooks',
      'SELECT, INSERT, UPDATE ON ' + database + '.booth_public_profile_reviews',
      'SELECT ON ' + database + '.booth_public_profile_blocks',
      'SELECT, UPDATE, DELETE ON ' + database + '.booth_public_profile_reports',
    ]) await pool.query('GRANT ' + grant + ' TO ?@?', principal);
    reviewerPool = createPool({ ...opts, database, user: reviewerName, password: reviewerPassword });
    const accounts = new MySqlMobileAccountStore(pool), safety = new MySqlPublicProfileSafety(pool);
    const reviewer = new MySqlPublicProfileSafety(reviewerPool);
    await accounts.check(); assert.ok(accounts.songbookEnabled); assert.ok(await safety.check()); assert.ok(await reviewer.check());
    for (const attempt of [
      'SELECT email,password_hash FROM booth_accounts',
      'SELECT token_hash FROM booth_account_sessions',
      'UPDATE booth_accounts SET name=name WHERE 1=0',
      'UPDATE booth_account_profiles SET bio=bio WHERE 1=0',
      'UPDATE booth_account_songbooks SET data_json=data_json WHERE 1=0',
    ]) await assert.rejects(reviewerPool.query(attempt), /denied/i);
    const now = Date.now();
    const [author, viewer] = await Promise.all(['author', 'viewer'].map(async name => {
      const session = { tokenHash: token(), expires: now + 60_000 };
      const account = await accounts.registerPassword({ email: name + '@example.test', name, passwordHash: 'v2:fixture' }, session);
      assert.ok(account);
      return { account, session };
    }));
    const owner = author.account.id, visitor = viewer.account.id;
    const authorMutate = (input: Parameters<typeof safety.mutate>[2]) => safety.mutate(owner, author.session.tokenHash, input, () => now);
    const visitorMutate = (input: Parameters<typeof safety.mutate>[2]) => safety.mutate(visitor, viewer.session.tokenHash, input, () => now);
    const data: SingerSongbook = { ...EMPTY_SONGBOOK, favoriteArtists: ['Example Artist'], favoriteRooms: [{ slug: 'favorite-room', name: 'Private room' }],
      visibility: { publicProfile: true, artists: true, history: false, playlists: [], avatar: true } };
    await accounts.saveSongbook(author.session.tokenHash, 0, data, randomUUID(), () => now);
    const firstSlug = (await accounts.getSongbook(owner)).publicSlug!;
    assert.ok(firstSlug);
    assert.equal((await safety.status(owner)).publication, 'needs-consent');
    assert.equal(await safety.readPublic(firstSlug), null);
    await authorMutate({ action: 'consent', version: PUBLIC_PROFILE_RULES_VERSION });
    assert.equal((await safety.status(owner)).publication, 'pending');
    const approve = async () => {
      const draft = await reviewer.reviewCandidate(owner);
      assert.ok(draft?.digest);
      await reviewer.reviewDecision(owner, 'approve', draft.digest);
      return draft.digest;
    }
    const firstDigest = await approve();
    assert.equal((await safety.readPublic(firstSlug))?.contentHash, firstDigest);
    assert.equal((await safety.readPublic(firstSlug, owner))?.ownProfile, true);
    await accounts.saveSongbook(author.session.tokenHash, 1, { ...data, favoriteRooms: [] }, randomUUID(), () => now);
    assert.equal((await safety.readPublic(firstSlug))?.contentHash, firstDigest, 'Private-only changes keep the approved projection.');
    const report = { action: 'report' as const, slug: firstSlug, contentHash: firstDigest, requestId: randomUUID(), reason: 'spam' as const, details: 'Fictional evidence' };
    const accepted = await visitorMutate(report);
    assert.ok(accepted.receipt);
    assert.deepEqual(await visitorMutate(report), accepted);
    assert.equal((await reviewer.reportEvidence(accepted.receipt))?.profile.name, 'author');
    assert.deepEqual((await reviewer.reports('')).map(row => row.receipt), [accepted.receipt]);
    await accounts.saveProfileDetails(owner, { bio: 'New draft', pronouns: '', avatar: 'data:image/jpeg;base64,/9j/2Q==' });
    assert.equal(await safety.readPublic(firstSlug), null, 'A public photo or bio change immediately hides unreviewed content.');
    await assert.rejects(reviewer.reviewDecision(owner, 'approve', firstDigest), /PROFILE_CHANGED_OR_UNAVAILABLE/);
    const secondDigest = await approve();
    assert.notEqual(firstDigest, secondDigest);
    await assert.rejects(visitorMutate({ ...report, requestId: randomUUID() }), /PROFILE_CHANGED/);
    assert.deepEqual(await visitorMutate(report), accepted, 'Uncertain earlier receipt is replayed after public content changes.');
    assert.equal((await reviewer.reportEvidence(accepted.receipt))?.profile.bio, '');
    await visitorMutate({ action: 'block', slug: firstSlug });
    const block = (await safety.status(visitor)).blocked[0];
    assert.ok(block);
    assert.equal(await safety.readPublic(firstSlug, visitor), null);
    assert.ok(await safety.readPublic(firstSlug));
    await accounts.saveSongbook(viewer.session.tokenHash, 0, { ...EMPTY_SONGBOOK,
      visibility: { ...EMPTY_SONGBOOK.visibility, publicProfile: true } }, randomUUID(), () => now);
    await visitorMutate({ action: 'consent', version: PUBLIC_PROFILE_RULES_VERSION });
    const visitorDraft = await reviewer.reviewCandidate(visitor);
    assert.ok(visitorDraft?.digest);
    await reviewer.reviewDecision(visitor, 'approve', visitorDraft.digest);
    assert.equal(await safety.readPublic(visitorDraft.profile.slug, owner), null, 'Contact block hides both signed-in public profiles.');
    assert.ok(await safety.readPublic(visitorDraft.profile.slug));
    await accounts.saveSongbook(author.session.tokenHash, 2, { ...data, visibility: { ...data.visibility, publicProfile: false } }, randomUUID(), () => now);
    assert.equal(await safety.readPublic(firstSlug), null);
    await accounts.saveSongbook(author.session.tokenHash, 3, data, randomUUID(), () => now);
    const secondSlug = (await accounts.getSongbook(owner)).publicSlug!;
    assert.notEqual(secondSlug, firstSlug);
    assert.equal(await safety.readPublic(secondSlug), null);
    await approve();
    assert.equal(await safety.readPublic(secondSlug, visitor), null);
    await visitorMutate({ action: 'unblock', id: block.id });
    assert.ok(await safety.readPublic(secondSlug, visitor));
    await reviewer.reviewDecision(owner, 'suspend');
    assert.equal(await safety.readPublic(secondSlug), null);
    assert.equal((await safety.status(owner)).publication, 'suspended');
    await reviewer.reviewDecision(owner, 'resume');
    assert.equal((await safety.status(owner)).publication, 'pending');
    await approve();
    await visitorMutate({ action: 'block', slug: secondSlug });
    await reviewer.resolveReport(accepted.receipt, now);
    assert.equal((await reviewer.reports('')).length, 0);
    assert.equal(await reviewer.pruneResolvedReports(now + 89 * 24 * 60 * 60_000), 0);
    assert.ok(await reviewer.reportEvidence(accepted.receipt));
    assert.equal(await reviewer.pruneResolvedReports(now + 91 * 24 * 60 * 60_000), 1);
    assert.equal(await reviewer.reportEvidence(accepted.receipt), null);
    await visitorMutate({ action: 'unblock', id: (await safety.status(visitor)).blocked[0].id });
    const finalPublic = await safety.readPublic(secondSlug);
    assert.ok(finalPublic);
    const unresolved = await visitorMutate({ ...report, slug: secondSlug, contentHash: finalPublic.contentHash, requestId: randomUUID() });
    assert.ok(unresolved.receipt);
    await visitorMutate({ action: 'block', slug: secondSlug });
    assert.equal(await accounts.deleteAccount(author.session.tokenHash, () => now), true);
    assert.equal(await reviewer.reportEvidence(unresolved.receipt), null);
    assert.equal(await safety.readPublic(secondSlug), null);
    assert.equal(await reviewer.reportEvidence(accepted.receipt), null);
    assert.deepEqual((await safety.status(visitor)).blocked, []);
  } finally { if (reviewerPool) await reviewerPool.end(); await pool.end(); }
});
