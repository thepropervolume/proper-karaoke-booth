import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { request } from 'node:https';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInitialState } from '../../src/domain';
import { projectHostControllerShow } from '../../src/domain/remote-host-controller';
import { createRemoteHostApi } from '../../src/main/remote-host-api';
import { RemoteHostCredentials } from '../../src/main/remote-host-credentials';
import { startPrivateHttps } from '../../src/main/remote-https';

test('the private host page session gates status and only permits current allowlisted commands', async () => {
  const cert = await readFile('tests/fixtures/tls/test-only.crt');
  const key = await readFile('tests/fixtures/tls/test-only.key');
  const state = createInitialState('fixture', 'initial');
  let actionCount = 0;
  let now = 0;
  const api = createRemoteHostApi({
    snapshot: () => projectHostControllerShow(state, 'fifo', now),
    apply: async (command, authorized) => {
      assert(authorized());
      assert.equal(command.action, 'play-pause');
      actionCount++;
      state.revision++;
      return 'applied';
    },
  }, async (username, password) => username === 'demo' && password === 'synthetic-test-password', () => now);
  const server = await startPrivateHttps({ address: '127.0.0.1', hostname: 'localhost', port: 0, cert, key,
    onError: () => {} }, api.handle);
  async function post(path: string, body: object, token?: string, origin?: string) {
    return new Promise<{ status?: number; value: Record<string, unknown> }>((resolve, reject) => {
      const data = JSON.stringify(body);
      const req = request(server.origin + '/api/host/' + path, { family: 4, method: 'POST', ca: cert,
        headers: { Origin: origin ?? server.origin, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data),
          ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      }, res => {
        let text = ''; res.setEncoding('utf8'); res.on('data', chunk => { text += chunk; });
        res.on('end', () => resolve({ status: res.statusCode, value: JSON.parse(text) }));
      });
      req.on('error', reject); req.end(data);
    });
  }
  try {
    api.setActive(true);
    const login = { username: 'demo', password: 'synthetic-test-password' };
    assert.equal((await post('status', {})).status, 401);
    assert.equal((await post('status', {}, 'a'.repeat(43))).status, 401);
    assert.equal((await post('session', { ...login, password: 'wrong' })).status, 401);
    assert.equal((await post('session', login, undefined, 'https://example.test')).status, 403);
    const signedIn = await post('session', login);
    assert.equal(signedIn.status, 200);
    const token = signedIn.value.token as string;
    assert.match(token, /^[\w-]{43}$/);
    const status = await post('status', {}, token);
    assert.deepEqual(status.value, { showId: 'fixture', epoch: 'initial', revision: 0, playback: null, upcoming: [], pending: [] });
    const command = { action: 'play-pause', revision: 0, showId: 'fixture', epoch: 'initial' };
    assert.equal((await post('command', { ...command, action: 'replace-settings' }, token)).status, 400);
    assert.equal((await post('command', command, token)).value.result, 'applied');
    assert.equal((await post('command', command, token)).status, 409);
    assert.equal(actionCount, 1);
    api.rotate();
    assert.equal((await post('status', {}, token)).status, 401);
    const second = (await post('session', login)).value.token as string;
    now += 15 * 60 * 1000;
    assert.equal((await post('status', {}, second)).status, 401);
    api.setActive(false);
    assert.equal((await post('session', login)).status, 503);
  } finally { await server.close(); }
});

test('the global sign-in survives a restart without storing the password', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'karabooth-remote-credentials-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, 'controller.json'), password = 'test-controller-password!';
  const settings = new RemoteHostCredentials(path);
  await settings.save({ username: 'demo', password });
  const disk = await readFile(path, 'utf8');
  assert(!disk.includes(password));
  const restored = new RemoteHostCredentials(path);
  await restored.load();
  assert.equal(restored.username(), 'demo');
  assert.equal(await restored.authenticate('demo', password), true);
  await restored.save({ username: 'admin', password: 'replacement-test-password!' });
  assert.equal(await restored.authenticate('demo', password), false);
});

test('a four-character controller password can be displayed through secure storage after a restart', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'karabooth-remote-reveal-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, 'controller.json');
  const password = 'demo';
  const sealed = Buffer.from('opaque-protected-fixture');
  let available = true;
  const cipher = async () => ({
    available: async () => available,
    encrypt: async (value: string) => { assert.equal(value, password); return sealed; },
    decrypt: async (value: Buffer) => { assert.deepEqual(value, sealed); return { result: password }; },
  });
  const credentials = new RemoteHostCredentials(path, cipher);
  await assert.rejects(credentials.save({ username: 'dj', password: 'abc' }), /at least 4/);
  await credentials.save({ username: 'dj', password });
  assert.ok(!(await readFile(path, 'utf8')).includes(password));
  const reopened = new RemoteHostCredentials(path, cipher);
  await reopened.load();
  assert.equal(reopened.canRevealPassword(), true);
  assert.equal(await reopened.authenticate('dj', password), true);
  assert.equal(await reopened.revealPassword(), password);
  available = false;
  await assert.rejects(reopened.revealPassword(), /unavailable/);
  assert.equal(await reopened.authenticate('dj', password), true);
  await reopened.save({ username: 'dj', password: 'other-password' });
  assert.equal(reopened.canRevealPassword(), false);
  await assert.rejects(reopened.revealPassword(), /cannot be displayed/);
});
