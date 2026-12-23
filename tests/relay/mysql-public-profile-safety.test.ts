import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { test } from 'node:test';
import { createPool, type Pool } from 'mysql2/promise';
import { EMPTY_SONGBOOK, type SingerSongbook } from '../../src/domain/singer-songbook';
import { PUBLIC_PROFILE_RULES_VERSION, parsePublicProfileSafetyAction } from '../../src/domain/public-profile-safety';
import { MySqlMobileAccountStore } from '../../src/relay/mysql-mobile-accounts';
import { MySqlPublicProfileSafety, publicProfileDigest } from '../../src/relay/public-profile-safety';

const connectionFile = process.env.TPV_PUBLIC_SAFETY_MYSQL_TEST_CONNECTION;
const enabled = !!connectionFile && isAbsolute(connectionFile);
const token = () => createHash('sha256').update(randomUUID()).digest('hex');
// Pause only the reviewer's real SELECT after its result is materialized, so
// owner edits happen precisely between the checksum read and approval write.
function pauseApprovalAfterProjection(pool: Pool) {
  let reached!: () => void, proceed!: () => void;
  let paused = false;
  const ready = new Promise<void>(resolve => { reached = resolve; });
  const release = new Promise<void>(resolve => { proceed = resolve; });
  const instrumented = new Proxy(pool, {
    get(target, property) {
      if (property === 'getConnection') return async () => {
        const db = await target.getConnection();
        return new Proxy(db, {
          get(connection, method) {
            if (method === 'execute') return async (...args: unknown[]) => {
              const result = await Reflect.apply(connection.execute, connection, args);
              const statement = args[0];
              if (!paused && typeof statement === 'string' && statement.includes('FROM booth_accounts a LEFT JOIN booth_account_profiles') &&
                  statement.includes('WHERE a.id=?')) {
                paused = true; reached(); await release;
              }
              return result;
            };
            const member = Reflect.get(connection, method, connection);
            return typeof member === 'function' ? member.bind(connection) : member;
          },
        });
      };
      const member = Reflect.get(target, property, target);
      return typeof member === 'function' ? member.bind(target) : member;
    },
  });
  return { reviewer: new MySqlPublicProfileSafety(instrumented), ready, proceed };
}

async function whileApprovalPaused(pool: Pool, accountId: number, digest: string, during: () => Promise<void>) {
  const gate = pauseApprovalAfterProjection(pool);
  const approval = gate.reviewer.reviewDecision(accountId, 'approve', digest);
  try {
    await Promise.race([gate.ready, approval.then(() => { throw new Error('Approval finished without the projection checkpoint.'); })]);
    await during();
  } finally {
    gate.proceed();
    await approval;
  }
}
async function quickly<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([work, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('Owner mutation was blocked by the reviewer.')), 2500);
    })]);
  } finally { clearTimeout(timer); }
}
test('public safety DTO forbids impersonation and pins report evidence to the visible checksum', () => {
  const report = { action: 'report', slug: 's'.repeat(43), requestId: randomUUID(), reason: 'other', details: 'Fixture', contentHash: 'a'.repeat(64) };
  assert.deepEqual(parsePublicProfileSafetyAction(report), report);
  assert.equal(parsePublicProfileSafetyAction({ ...report, reporterId: 7 }), null);
  assert.equal(parsePublicProfileSafetyAction({ ...report, contentHash: '' }), null);
  assert.equal(parsePublicProfileSafetyAction({ ...report, details: 'bad\ntext' }), null);
  assert.equal(parsePublicProfileSafetyAction({ action: 'consent', version: 'old' }), null);
});

test('operator candidate and historical evidence expose only selected content, consent and resolution metadata', async () => {
  const slug = 's'.repeat(43), receipt = 'r'.repeat(43);
  const profile = { slug, name: 'Fixture Singer', bio: 'Selected bio', favoriteArtists: [], playlists: [], history: [] };
  const digest = publicProfileDigest(profile);
  const data: SingerSongbook = { ...EMPTY_SONGBOOK, favoriteArtists: ['Private artist'], favoriteRooms: [{ slug: 'private-room', name: 'Private room' }],
    visibility: { ...EMPTY_SONGBOOK.visibility, publicProfile: true } };
  const candidate = { accountId: 17, name: profile.name, bio: profile.bio, avatar: null, revision: 1, dataJson: JSON.stringify(data),
    publicSlug: slug, operationsJson: JSON.stringify([randomUUID()]), consentVersion: null as string | null,
    approvedHash: null as string | null, suspended: 0, email: 'private@example.test' };
  const evidence = { accountId: 17, contentHash: digest, reason: 'spam', details: 'Historical fixture', snapshot: JSON.stringify(profile),
    createdAt: 1000, resolvedAt: null as number | null, reporterId: 42, reporterEmail: 'reporter@example.test' };
  const pool = { execute: async (statement: string, params: unknown[]) => {
    if (statement.includes('WHERE a.id=?')) {
      assert.deepEqual(params, [17]);
      assert.doesNotMatch(statement, /\bemail\b|password_hash|booth_account_sessions/i);
      return [[candidate]];
    }
    assert.match(statement, /resolved_at AS resolvedAt/);
    assert.doesNotMatch(statement, /\breporter_id\b|\bemail\b|request_id|data_json/i);
    assert.deepEqual(params, [receipt]);
    return [[evidence]];
  } } as unknown as Pool;
  const reviewer = new MySqlPublicProfileSafety(pool);
  assert.deepEqual(await reviewer.reviewCandidate(17), { accountId: 17, state: 'needs-consent', consent: false, suspended: false, digest, profile });
  candidate.consentVersion = PUBLIC_PROFILE_RULES_VERSION;
  assert.deepEqual(await reviewer.reviewCandidate(17), { accountId: 17, state: 'pending', consent: true, suspended: false, digest, profile });
  candidate.suspended = 1;
  assert.deepEqual(await reviewer.reviewCandidate(17), { accountId: 17, state: 'suspended', consent: true, suspended: true, digest, profile });
  const expected = { receipt, accountId: 17, contentHash: digest, reason: evidence.reason, details: evidence.details, createdAt: 1000, resolvedAt: null, profile };
  assert.deepEqual(await reviewer.reportEvidence(receipt), expected);
  evidence.resolvedAt = 2000;
  candidate.bio = 'New current bio';
  assert.deepEqual(await reviewer.reportEvidence(receipt), { ...expected, resolvedAt: 2000 });
  evidence.snapshot = JSON.stringify({ ...profile, bio: 'Tampered snapshot' });
  await assert.rejects(reviewer.reportEvidence(receipt), /Stored report evidence is invalid/);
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
    // A unique index alone does not prove canonical username storage. Existing
    // malformed migrations must disable aliases while preserving email accounts.
    const usernameSchema = new MySqlMobileAccountStore(pool);
    await usernameSchema.check();
    assert.ok(usernameSchema.usernamesEnabled);
    for (const wrong of [
      'VARCHAR(30) CHARACTER SET ascii COLLATE ascii_general_ci NOT NULL',
      'VARCHAR(31) CHARACTER SET ascii COLLATE ascii_bin NOT NULL',
      'VARCHAR(30) CHARACTER SET ascii COLLATE ascii_bin NULL',
    ]) {
      await pool.query('ALTER TABLE booth_account_usernames MODIFY username ' + wrong);
      await usernameSchema.check();
      assert.equal(usernameSchema.usernamesEnabled, false, 'Rejected username column: ' + wrong);
    }
    await pool.query('ALTER TABLE booth_account_usernames MODIFY username VARCHAR(30) CHARACTER SET ascii COLLATE ascii_bin NOT NULL');
    await usernameSchema.check();
    assert.ok(usernameSchema.usernamesEnabled);
    // Match the production reviewer boundary: approved source columns are
    // readable, and only dedicated safety records are writable.
    const reviewerName = 'tpv_review_qa_' + randomUUID().replace(/-/g, '').slice(0, 12);
    const reviewerPassword = randomBytes(32).toString('hex');
    const principal = [reviewerName, '127.0.0.1'];
    await pool.query('CREATE USER ?@? IDENTIFIED BY ?', [...principal, reviewerPassword]);
    for (const grant of [
      'SELECT (id,name) ON ' + database + '.booth_accounts',
      'SELECT (account_id,bio,avatar) ON ' + database + '.booth_account_profiles',
      'SELECT (account_id,username) ON ' + database + '.booth_account_usernames',
      'SELECT (account_id,revision,data_json,public_slug,operations_json) ON ' + database + '.booth_account_songbooks',
      'SELECT ON ' + database + '.booth_public_profile_reviews',
      'INSERT (account_id,suspended), UPDATE (approved_hash,suspended) ON ' + database + '.booth_public_profile_reviews',
      'SELECT ON ' + database + '.booth_public_profile_blocks',
      'SELECT, DELETE, UPDATE (resolved_at) ON ' + database + '.booth_public_profile_reports',
    ]) await pool.query('GRANT ' + grant + ' TO ?@?', principal);
    reviewerPool = createPool({ ...opts, database, user: reviewerName, password: reviewerPassword });
    const accounts = new MySqlMobileAccountStore(pool), safety = new MySqlPublicProfileSafety(pool);
    const reviewer = new MySqlPublicProfileSafety(reviewerPool);
    await accounts.check(); assert.ok(accounts.songbookEnabled); assert.ok(accounts.usernamesEnabled); assert.ok(await safety.check()); assert.ok(await reviewer.check());
    for (const attempt of [
      'SELECT email,password_hash FROM booth_accounts',
      'SELECT token_hash FROM booth_account_sessions',
      'UPDATE booth_accounts SET name=name WHERE 1=0',
      'UPDATE booth_account_profiles SET bio=bio WHERE 1=0',
      'UPDATE booth_account_usernames SET username=username WHERE 1=0',
      'UPDATE booth_account_songbooks SET data_json=data_json WHERE 1=0',
      'UPDATE booth_public_profile_reviews SET consent_version=consent_version WHERE 1=0',
    ]) await assert.rejects(reviewerPool.query(attempt), /denied/i);
    const now = Date.now();
    const [author, viewer] = await Promise.all(['author', 'viewer'].map(async name => {
      const session = { tokenHash: token(), expires: now + 60_000 };
      const account = await accounts.registerPassword({ email: name + '@example.test', name, passwordHash: 'v2:fixture' }, session);
      assert.ok(account);
      return { account, session };
    }));
    const owner = author.account.id, visitor = viewer.account.id;
    assert.equal(await accounts.username(owner), null);
    assert.equal(await accounts.saveUsername(author.session.tokenHash, 'author-test', () => now), 'saved');
    assert.equal(await accounts.saveUsername(viewer.session.tokenHash, 'author-test', () => now), 'taken');
    assert.equal((await accounts.accountByUsername('author-test'))?.id, owner);
    assert.equal(await safety.readPublicByUsername('author-test'), null, 'Private custom handles are not discoverable.');
    assert.equal(await safety.reference(owner), undefined);
    const authorMutate = (input: Parameters<typeof safety.mutate>[2]) => safety.mutate(owner, author.session.tokenHash, input, () => now);
    const visitorMutate = (input: Parameters<typeof safety.mutate>[2]) => safety.mutate(visitor, viewer.session.tokenHash, input, () => now);
    const data: SingerSongbook = { ...EMPTY_SONGBOOK, favoriteArtists: ['Example Artist'], favoriteRooms: [{ slug: 'favorite-room', name: 'Private room' }],
      visibility: { publicProfile: true, artists: true, history: false, playlists: [], avatar: true } };
    await accounts.saveSongbook(author.session.tokenHash, 0, data, randomUUID(), () => now);
    const firstSlug = (await accounts.getSongbook(owner)).publicSlug!;
    assert.ok(firstSlug);
    assert.equal((await safety.status(owner)).publication, 'needs-consent');
    assert.equal(await safety.readPublic(firstSlug), null);
    assert.equal((await reviewer.reviewCandidate(owner))?.consent, false);
    await authorMutate({ action: 'consent', version: PUBLIC_PROFILE_RULES_VERSION });
    assert.equal((await safety.status(owner)).publication, 'pending');
    const approve = async () => {
      const draft = await reviewer.reviewCandidate(owner);
      assert.ok(draft?.digest);
      assert.equal(draft.consent, true);
      await reviewer.reviewDecision(owner, 'approve', draft.digest);
      return draft.digest;
    }
    const firstDigest = await approve();
    assert.equal((await safety.readPublicByUsername('author-test'))?.username, 'author-test');
    assert.equal((await safety.readPublicByUsername('author-test'))?.profile.username, undefined);
    assert.equal(await safety.reference(owner), firstSlug);
    assert.equal(await safety.readPublicByUsername('author@example.test'), null, 'Email defaults are never public lookups.');
    assert.equal((await safety.readPublic(firstSlug))?.contentHash, firstDigest);
    assert.equal((await safety.readPublic(firstSlug, owner))?.ownProfile, true);
    await accounts.saveSongbook(author.session.tokenHash, 1, { ...data, favoriteRooms: [] }, randomUUID(), () => now);
    assert.equal((await safety.readPublic(firstSlug))?.contentHash, firstDigest, 'Private-only changes keep the approved projection.');
    const report = { action: 'report' as const, slug: firstSlug, contentHash: firstDigest, requestId: randomUUID(), reason: 'spam' as const, details: 'Fictional evidence' };
    const accepted = await visitorMutate(report);
    assert.ok(accepted.receipt);
    assert.deepEqual(await visitorMutate(report), accepted);
    assert.equal((await reviewer.reportEvidence(accepted.receipt))?.profile.name, 'author');
    assert.equal((await reviewer.reportEvidence(accepted.receipt))?.resolvedAt, null);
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
    assert.equal(await safety.readPublicByUsername('author-test', visitor), null);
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
    await reviewer.resolveReport(accepted.receipt, now + 1);
    assert.equal((await reviewer.reportEvidence(accepted.receipt))?.resolvedAt, now);
    assert.equal((await reviewer.reports('')).length, 0);
    assert.equal(await reviewer.pruneResolvedReports(now + 89 * 24 * 60 * 60_000), 0);
    assert.ok(await reviewer.reportEvidence(accepted.receipt));
    assert.equal(await reviewer.pruneResolvedReports(now + 91 * 24 * 60 * 60_000), 1);
    assert.equal(await reviewer.reportEvidence(accepted.receipt), null);
    await visitorMutate({ action: 'unblock', id: (await safety.status(visitor)).blocked[0].id });
    assert.equal(await accounts.saveUsername(author.session.tokenHash, 'author-renamed', () => now), 'saved');
    assert.equal(await safety.readPublicByUsername('author-test'), null);
    assert.equal(await safety.readPublicByUsername('author-renamed'), null, 'Changed handle is reviewed before publication.');
    assert.equal(await safety.readPublic(secondSlug), null);
    await approve();
    assert.equal((await safety.readPublicByUsername('author-renamed'))?.contentHash, (await safety.readPublic(secondSlug))?.contentHash);
    const finalPublic = await safety.readPublic(secondSlug);
    assert.ok(finalPublic);
    const unresolved = await visitorMutate({ ...report, slug: secondSlug, contentHash: finalPublic.contentHash, requestId: randomUUID() });
    assert.ok(unresolved.receipt);
    await visitorMutate({ action: 'block', slug: secondSlug });
    assert.equal(await accounts.deleteAccount(author.session.tokenHash, () => now), true);
    assert.equal(await accounts.accountByUsername('author-renamed'), null);
    assert.equal(await reviewer.reportEvidence(unresolved.receipt), null);
    assert.equal(await safety.readPublic(secondSlug), null);
    assert.equal(await reviewer.reportEvidence(accepted.receipt), null);
    assert.deepEqual((await safety.status(visitor)).blocked, []);

    const raceSession = { tokenHash: token(), expires: now + 60_000 };
    const raceOwner = await accounts.registerPassword({ email: 'race@example.test', name: 'Race Singer', passwordHash: 'v2:fixture' }, raceSession);
    assert.ok(raceOwner);
    const raceId = raceOwner.id;
    // Suspend also works before there is a consent or Songbook record.
    await reviewer.reviewDecision(raceId, 'suspend');
    assert.equal((await safety.status(raceId)).publication, 'suspended');
    await reviewer.reviewDecision(raceId, 'resume');
    assert.equal((await safety.status(raceId)).publication, 'private');
    await accounts.saveSongbook(raceSession.tokenHash, 0, data, randomUUID(), () => now);
    await safety.mutate(raceId, raceSession.tokenHash, { action: 'consent', version: PUBLIC_PROFILE_RULES_VERSION }, () => now);
    const raceDraft = await reviewer.reviewCandidate(raceId);
    assert.ok(raceDraft?.digest);
    const raceSlug = raceDraft.profile.slug;
    await whileApprovalPaused(reviewerPool, raceId, raceDraft.digest, async () => {
      await quickly(accounts.saveProfileDetails(raceId, { pronouns: '', bio: 'Concurrent edit', avatar: null }));
      assert.equal(await safety.readPublic(raceSlug), null);
    });
    // A stale approved digest may have been recorded, but no stale or changed
    // content becomes public. The exact new projection is still pending review.
    assert.equal(await safety.readPublic(raceSlug), null);
    assert.equal((await safety.status(raceId)).publication, 'pending');
    const changed = await reviewer.reviewCandidate(raceId);
    assert.ok(changed?.digest);
    assert.notEqual(changed.digest, raceDraft.digest);
    await reviewer.reviewDecision(raceId, 'approve', changed.digest);
    assert.ok(await safety.readPublic(raceSlug));
    let suspension: Promise<void> | undefined;
    await whileApprovalPaused(reviewerPool, raceId, changed.digest, async () => {
      suspension = reviewer.reviewDecision(raceId, 'suspend');
      const completed = await Promise.race([suspension.then(() => true), new Promise<false>(resolve => setTimeout(() => resolve(false), 100))]);
      assert.equal(completed, false, 'Suspension waits behind the locked review row.');
    });
    await suspension;
    assert.equal((await safety.status(raceId)).publication, 'suspended');
    assert.equal(await safety.readPublic(raceSlug), null);
    await reviewer.reviewDecision(raceId, 'resume');
    await whileApprovalPaused(reviewerPool, raceId, changed.digest, async () => {
      const withdrawal = await quickly(accounts.saveSongbook(raceSession.tokenHash, 1,
        { ...data, visibility: { ...data.visibility, publicProfile: false } }, randomUUID(), () => now));
      assert.equal(withdrawal.kind, 'saved');
      assert.equal(await safety.readPublic(raceSlug), null);
    });
    assert.equal(await safety.readPublic(raceSlug), null);
    await accounts.saveSongbook(raceSession.tokenHash, 2, data, randomUUID(), () => now);
    const rotated = await reviewer.reviewCandidate(raceId);
    assert.ok(rotated?.digest);
    assert.notEqual(rotated.profile.slug, raceSlug);
    assert.equal(await safety.readPublic(rotated.profile.slug), null);
    assert.equal((await safety.status(raceId)).publication, 'pending');
    await reviewer.reviewDecision(raceId, 'approve', rotated.digest);
    assert.ok(await safety.readPublic(rotated.profile.slug));
  } finally { if (reviewerPool) await reviewerPool.end(); await pool.end(); }
});
