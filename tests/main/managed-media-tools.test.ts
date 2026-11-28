import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ManagedMediaTools, pinnedYtDlp, type PinnedMediaTool } from '../../src/main/managed-media-tools';
import { parseSettings } from '../../src/domain/settings';

const fixture = Buffer.from('Synthetic executable payload, never run.');
const pin: PinnedMediaTool = { name: 'yt-dlp.exe', version: 'synthetic', bytes: fixture.length,
  sha256: createHash('sha256').update(fixture).digest('hex'),
  url: 'https://github.com/yt-dlp/test/releases/download/pinned/yt-dlp.exe' };

test('yt-dlp defaults to the verified Stable pin and preserves the Nightly preference', () => {
  assert.equal(parseSettings({}).ytDlpChannel, 'stable');
  assert.equal(parseSettings({ ytDlpChannel: 'nightly' }).ytDlpChannel, 'nightly');
  assert.throws(() => parseSettings({ ytDlpChannel: 'untrusted' }), /release channel/);
  for (const platform of ['win32', 'darwin', 'linux'] as const) {
    const stable = pinnedYtDlp('stable', platform, 'x64'), nightly = pinnedYtDlp('nightly', platform, 'x64');
    assert.ok(stable && nightly && stable.sha256 !== nightly.sha256);
    assert.equal(new URL(stable.url).origin, 'https://github.com');
  }
  assert.ok(pinnedYtDlp('stable', 'darwin', 'arm64'));
  assert.equal(pinnedYtDlp('stable', 'freebsd', 'x64'), null);
});

test('concurrent first use stages one verified asset and repairs a corrupted cache slot', async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'tpv-managed-tools-')));
  let requests = 0;
  const service = new ManagedMediaTools(dir, async input => {
    requests++;
    return String(input) === pin.url
      ? new Response(null, { status: 302, headers: { location: 'https://release-assets.githubusercontent.com/synthetic' } })
      : new Response(fixture);
  }, () => pin);
  try {
    assert.deepEqual(await service.status('stable'), { version: 'synthetic', ready: false });
    const [first, second] = await Promise.all([service.prepare('stable'), service.prepare('stable')]);
    assert.equal(first, second);
    assert.deepEqual(await readFile(first), fixture);
    assert.equal(requests, 2);
    assert.deepEqual(await service.status('stable'), { version: 'synthetic', ready: true });
    assert.equal(await service.prepare('stable'), first);
    assert.equal(requests, 2);
    await writeFile(first, Buffer.alloc(fixture.length, 0));
    assert.equal((await service.status('stable')).ready, false);
    assert.equal(await service.prepare('stable'), first);
    assert.deepEqual(await readFile(first), fixture);
    assert.equal(requests, 4);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('bad digest, excessive bytes and unexpected redirects leave no executable', async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'tpv-managed-tools-')));
  let requests = 0;
  try {
    const extra = Buffer.concat([fixture, Buffer.from('untrusted')]);
    const bad = [
      () => new Response(Buffer.alloc(fixture.length, 0)),
      () => new Response(extra),
      () => new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/secret' } }),
    ];
    for (const response of bad) {
      const service = new ManagedMediaTools(dir, async () => { requests++; return response(); }, () => pin);
      await assert.rejects(service.prepare('nightly'), /verified yt-dlp/);
      assert.deepEqual(await readdir(dir), []);
    }
    assert.equal(requests, 3);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('POSIX managed assets can be prepared below a safely linked application profile',
  { skip: process.platform === 'win32' }, async () => {
    const dir = await realpath(await mkdtemp(join(tmpdir(), 'tpv-managed-profile-')));
    try {
      const actual = join(dir, 'owned-profile'), linked = join(dir, 'linked-profile');
      await mkdir(actual, { mode: 0o700 });
      await symlink(actual, linked);
      const service = new ManagedMediaTools(join(linked, 'managed-tools'), async () => new Response(fixture), () => pin);
      for (const channel of ['stable', 'nightly'] as const) {
        const tool = await service.prepare(channel);
        assert.equal(tool, join(actual, 'managed-tools', `${channel}-synthetic-yt-dlp.exe`));
        assert.deepEqual(await readFile(tool), fixture);
        assert.equal((await service.status(channel)).ready, true);
      }
    } finally { await rm(dir, { recursive: true, force: true }); }
  });

test('POSIX keeps the managed tools folder private and does not follow a link at that target',
  { skip: process.platform === 'win32' }, async () => {
    const dir = await realpath(await mkdtemp(join(tmpdir(), 'tpv-managed-private-')));
    try {
      const profile = join(dir, 'profile'), outside = join(dir, 'unrelated'), root = join(profile, 'managed-tools');
      await mkdir(profile, { mode: 0o700 }); await mkdir(outside, { mode: 0o700 });
      await symlink(outside, root);
      let requests = 0;
      const service = new ManagedMediaTools(root, async () => { requests++; return new Response(fixture); }, () => pin);
      await assert.rejects(service.prepare('stable'), /must be a private directory/);
      assert.deepEqual(await readdir(outside), []);
      await chmod(profile, 0o770);
      await assert.rejects(service.prepare('nightly'), /protected from other users/);
      assert.equal(requests, 0);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });

test('Linux skips a group-writable profile ancestor and uses a separate private cache',
  { skip: process.platform !== 'linux' }, async () => {
    const dir = await realpath(await mkdtemp(join(tmpdir(), 'tpv-managed-fallback-')));
    try {
      const shared = join(dir, 'shared'), profile = join(shared, 'profile'), linked = join(dir, 'linked');
      const unsafeCache = join(dir, 'unsafe-cache'), privateCache = join(dir, 'private-cache', 'karaoke-tools');
      await mkdir(profile, { recursive: true, mode: 0o700 });
      await chmod(shared, 0o775);
      await mkdir(unsafeCache, { mode: 0o700 });
      await symlink(unsafeCache, join(dir, 'unsafe-fallback'));
      await symlink(profile, linked);
      let requests = 0;
      const service = new ManagedMediaTools(join(linked, 'managed-tools'),
        async () => { requests++; return new Response(fixture); }, () => pin,
        [join(dir, 'unsafe-fallback'), privateCache]);
      for (const channel of ['stable', 'nightly'] as const) {
        assert.equal((await service.status(channel)).ready, false);
        const tool = await service.prepare(channel);
        assert.equal(tool, join(privateCache, `${channel}-synthetic-yt-dlp.exe`));
        assert.deepEqual(await readFile(tool), fixture);
        assert.equal((await service.status(channel)).ready, true);
        assert.equal(await service.prepare(channel), tool);
      }
      assert.deepEqual(await readdir(profile), []);
      assert.deepEqual(await readdir(unsafeCache), []);
      assert.equal(requests, 2);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
