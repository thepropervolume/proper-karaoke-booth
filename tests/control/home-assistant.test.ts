import assert from 'node:assert/strict';
import { chmod, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { CONTROL_CLI_EXIT, runControlCli } from '../../src/control/cli';
import { ownerOnlyDiscoveryAccess } from '../../src/control/discovery';
import { readControlHomeAssistant } from '../../src/control/home-assistant';
import { HOME_ASSISTANT_DISCOVERY_NAME } from '../../src/control/protocol';
import { fixtureAccess, httpControl, privateFixture, serverFixture } from './fixtures';

const registration = {
  device_id: '785f7238-572e-46f8-9aec-b1c793f8ad1a',
  endpoint: 'https://booth.example.test:48320',
  token: 'A'.repeat(43),
};
const publicStatus = {
  configured: true,
  deviceId: registration.device_id,
  endpoint: registration.endpoint,
};

test('Home Assistant bridge registration is owner-readable and the credential requires an explicit request', async () => {
  await serverFixture(async (_server, discovery, profile) => {
    const path = join(profile, HOME_ASSISTANT_DISCOVERY_NAME);
    const route = '/v1/home-assistant';
    const api = (suffix = '') => httpControl(discovery, route + suffix);
    assert.deepEqual((await api()).body, {
      ok: true,
      instance: { pid: discovery.pid, instanceId: discovery.instanceId, profileId: discovery.profileId },
      result: { configured: false },
    });
    await writeFile(path, JSON.stringify(registration));
    if (process.platform !== 'win32') await chmod(path, 0o644);
    assert.equal((await api('?includeToken=true')).status, 503);
    await ownerOnlyDiscoveryAccess.protect(path, false);

    const status = await api();
    assert.equal(status.status, 200);
    assert.deepEqual((status.body as { result: unknown }).result, publicStatus);
    assert.equal(status.headers['cache-control'], 'no-store');

    const withToken = await api('?includeToken=true');
    assert.equal(withToken.status, 200);
    assert.deepEqual((withToken.body as { result: unknown }).result, { ...publicStatus, token: registration.token });
    assert.equal((await httpControl(discovery, route + '?includeToken=true', { anonymous: true })).status, 401);
    assert.equal((await httpControl(discovery, route + '?includeToken=true', { headers: { Origin: 'https://example.test' } })).status, 403);
    assert.equal((await api('?includeToken=true&includeToken=true')).status, 400);
    assert.equal((await api('?includeToken=1')).status, 400);
    assert.equal((await api('?token=true')).status, 400);
    assert.equal((await httpControl(discovery, route, { method: 'POST' })).status, 405);
    assert.match(JSON.stringify((await httpControl(discovery, '/v1/capabilities')).body), /"home-assistant"/);
    assert.doesNotMatch(JSON.stringify((await httpControl(discovery, '/v1/capabilities')).body), new RegExp(registration.token));

    async function cli(command: string[]) {
      let stdout = '', stderr = '';
      const code = await runControlCli(['--profile-dir', profile, ...command], {
        access: fixtureAccess,
        out: text => { stdout += text; },
        err: text => { stderr += text; },
      });
      return { code, stdout, stderr };
    }
    const table = await cli(['home-assistant', 'status']);
    assert.equal(table.code, CONTROL_CLI_EXIT.ok);
    assert.match(table.stdout, /endpoint:/);
    assert.doesNotMatch(table.stdout, new RegExp(registration.token));
    const statusCli = await cli(['home-assistant', 'status', '--json']);
    assert.equal(statusCli.code, CONTROL_CLI_EXIT.ok);
    assert.deepEqual(JSON.parse(statusCli.stdout).result, publicStatus);
    const tokenCli = await cli(['home-assistant', 'status', '--include-token']);
    assert.equal(tokenCli.code, CONTROL_CLI_EXIT.ok);
    assert.equal(JSON.parse(tokenCli.stdout).result.token, registration.token);
    assert.equal(tokenCli.stderr, '');
    assert.equal((await cli(['state', '--include-token'])).code, CONTROL_CLI_EXIT.usage);
    assert.doesNotMatch((await cli(['state'])).stdout, new RegExp(registration.token));
  }, {
    adapter: { getState: () => ({ token: registration.token }), getSettings: () => ({}), getShortcuts: () => ({}), getHomeAssistant: readControlHomeAssistant },
    deadlineMs: 15000,
  });
});

test('Home Assistant bridge registration rejects malformed and unsafe destinations without returning file contents', async () => {
  await privateFixture(async profile => {
    const path = join(profile, HOME_ASSISTANT_DISCOVERY_NAME);
    const signal = new AbortController().signal;
    await writeFile(path, JSON.stringify({ ...registration, endpoint: 'http://127.0.0.1:48320' }));
    await ownerOnlyDiscoveryAccess.protect(path, false);
    assert.equal((await readControlHomeAssistant(profile, false, signal)).configured, true);
    for (const endpoint of [
      'http://192.0.2.14:48320', 'http://127.1:48320', 'https://example.test:0',
      'https://user:password@example.test', 'https://example.test/path', 'https://example.test/?q=secret',
      'https://example.test/#secret', 'https://example.test\\elsewhere', 'https://example.test:65536',
    ]) {
      await writeFile(path, JSON.stringify({ ...registration, endpoint }));
      await assert.rejects(readControlHomeAssistant(profile, true, signal), { code: 'unsafe-discovery' });
    }
    await writeFile(path, JSON.stringify({ ...registration, unexpected: true }));
    await assert.rejects(readControlHomeAssistant(profile, true, signal), { code: 'unsafe-discovery' });
  });
});
