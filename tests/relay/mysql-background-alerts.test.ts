import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { test } from 'node:test';
import { createPool, type RowDataPacket } from 'mysql2/promise';
import { EMPTY_SONGBOOK } from '../../src/domain/singer-songbook';
import { MySqlMobileAccountStore } from '../../src/relay/mysql-mobile-accounts';
import { MySqlBackgroundPushStore } from '../../src/relay/mysql-background-alerts';
import { accountPushHash, generationParticipant, pushConsentOwner, sha256 } from '../../src/relay/push-identifiers';
import type { PushRegistration } from '../../src/domain/background-alerts';
import type { PushEvent } from '../../src/relay/background-alerts';

// Use an empty, disposable local schema. TCP configuration is read from a
// private file so Windows can run the same test without a Unix socket.
const socketPath = process.env.TPV_PUSH_MYSQL_TEST_SOCKET;
const database = process.env.TPV_PUSH_MYSQL_TEST_DATABASE;
const configFile = process.env.TPV_PUSH_MYSQL_TEST_CONFIG;
const enabled = !!configFile || !!socketPath && !!database;

test('MySQL background alerts preserve account isolation and exact turn digests', { skip: !enabled, timeout: 30_000 }, async () => {
  const config = configFile ? JSON.parse(await readFile(configFile, 'utf8')) as { port: number; password: string; database: string } : undefined;
  if (config) {
    assert.ok(Number.isInteger(config.port) && config.port > 0 && config.port <= 65535);
    assert.equal(typeof config.password, 'string');
  } else assert.ok(socketPath && isAbsolute(socketPath));
  const schema = config?.database ?? database;
  assert.match(schema ?? '', /^tpv_push_test_[a-zA-Z0-9_]+$/);
  const pool = createPool({
    ...(config ? { host: '127.0.0.1', port: config.port, password: config.password } : { socketPath }),
    database: schema, user: 'root', connectionLimit: 4, multipleStatements: false,
  });
  try {
    const [identity] = await pool.query<(RowDataPacket & { db: string; user: string })[]>('SELECT DATABASE() AS db,CURRENT_USER() AS user');
    assert.equal(identity[0].db, schema);
    assert.match(identity[0].user, /^root@/);
    const [tables] = await pool.query<RowDataPacket[]>('SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA=DATABASE()');
    assert.equal(tables.length, 0, 'Use an empty disposable MySQL database.');
    for (const file of ['booth-accounts.sql', 'booth-push-alerts.sql']) {
      const sql = await readFile(new URL('../../deploy/queue-relay/' + file, import.meta.url), 'utf8');
      for (const statement of sql.split(';').map(value => value.trim()).filter(Boolean)) await pool.query(statement);
    }

    const accounts = new MySqlMobileAccountStore(pool), push = new MySqlBackgroundPushStore(pool);
    await accounts.check();
    await push.check();
    assert.equal(accounts.songbookEnabled, true);
    const now = Date.now(), mint = () => randomBytes(32).toString('base64url');
    async function singer(name: string) {
      const session = sha256(name);
      const account = await accounts.registerPassword({ email: name + '@example.test', name, passwordHash: 'synthetic-verifier' },
        { tokenHash: session, expires: now + 86_400_000 });
      assert.ok(account);
      const registration: PushRegistration = { installationId: mint(),
        ownerKey: pushConsentOwner(sha256('tpv-cohost-account-v1:' + account.id)), platform: 'android',
        deviceToken: 'synthetic-device-' + mint(), favoriteRooms: true, myTurn: true };
      return { account, session, registration };
    }
    const alice = await singer('Alice'), bob = await singer('Bob');
    assert.equal((await accounts.saveSongbook(alice.session, 0,
      { ...EMPTY_SONGBOOK, favoriteRooms: [{ slug: 'qa-favorite', name: 'QA Favorite' }] }, randomUUID(), () => now)).kind, 'saved');
    assert.equal(await push.register(bob.session, alice.registration, now), false);
    assert.equal(await push.register(alice.session, alice.registration, now), true);
    assert.equal(await push.register(bob.session, bob.registration, now), true);
    const room = { roomId: randomUUID(), generation: randomUUID(), slug: 'qa-favorite', expiresAt: now + 600_000 };
    const favorite: PushEvent = { room, kind: 'favorite-room', eventKey: sha256('favorite'), participants: [] };
    const turn: PushEvent = { room, kind: 'my-turn', eventKey: sha256('turn'),
      participants: [generationParticipant(accountPushHash(alice.account.id), room.generation)] };
    const installation = sha256(alice.registration.installationId);
    assert.deepEqual(await push.recipients(favorite, '', now), [installation]);
    assert.deepEqual(await push.recipients(turn, '', now), [installation]);
    const results = await Promise.all([push.claim(installation, turn, now), push.claim(installation, turn, now)]);
    assert.equal(results.filter(Boolean).length, 1);
    const receipt = results.find(Boolean);
    assert.ok(receipt);
    assert.equal(receipt.ownerKey, sha256('tpv-private-songbook-owner-v1:' + alice.account.id));
    const directed: PushEvent = { ...turn, eventKey: sha256('directed'), kind: 'offer-received' };
    const dj: PushEvent = { ...turn, eventKey: sha256('dj alert'), kind: 'dj-alert' };
    assert.deepEqual(await push.recipients(directed, '', now), []);
    assert.deepEqual(await push.recipients(dj, '', now), []);
    assert.ok(await push.register(alice.session, { ...alice.registration, songRequests: true, djAlerts: false }, now));
    assert.deepEqual(await push.recipients(directed, '', now), [installation]);
    assert.deepEqual(await push.recipients(dj, '', now), []);
    assert.ok(await push.claim(installation, directed, now));
    assert.equal(await push.claim(installation, directed, now), null);
    assert.ok(await push.register(alice.session, { ...alice.registration, songRequests: true, djAlerts: true }, now));
    assert.deepEqual(await push.recipients(dj, '', now), [installation]);
    assert.equal(await push.stillEligible(installation, receipt.tokenHash, turn, now), true);
    const nextTurn = { ...turn, eventKey: sha256('next turn') };
    assert.equal(await push.claim(installation, nextTurn, now + 1_000), null);
    assert.ok(await push.claim(installation, nextTurn, now + 21_000));
    assert.ok(await push.claim(installation, favorite, now));
    assert.equal(await push.claim(installation, favorite, now), null);
    await push.unregister(bob.session, alice.registration.installationId);
    assert.equal(await push.stillEligible(installation, receipt.tokenHash, turn, now), true);
    await accounts.removeSession(alice.session);
    assert.equal(await push.stillEligible(installation, receipt.tokenHash, turn, now), false);
    const [devices] = await pool.execute<RowDataPacket[]>('SELECT COUNT(*) AS total FROM booth_push_devices WHERE installation_hash=?', [installation]);
    const [receipts] = await pool.execute<RowDataPacket[]>('SELECT COUNT(*) AS total FROM booth_push_receipts WHERE installation_hash=?', [installation]);
    assert.equal(Number(devices[0].total), 0);
    assert.equal(Number(receipts[0].total), 0);
    assert.equal(await accounts.deleteAccount(bob.session, () => now), true);
    const [remaining] = await pool.execute<RowDataPacket[]>('SELECT COUNT(*) AS total FROM booth_push_devices');
    assert.equal(Number(remaining[0].total), 0);
  } finally { await pool.end(); }
});
