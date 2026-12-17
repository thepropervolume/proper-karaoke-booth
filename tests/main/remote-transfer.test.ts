import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Writable } from 'node:stream';
import { finished } from 'node:stream/promises';
import { test } from 'node:test';
import { Server, utils, type SFTPWrapper } from 'ssh2';
import { parseRemoteTransferConnection } from '../../src/domain/remote-transfer';
import { RemoteTransferLibrary, remoteTransferScope, type RemoteTransferFile } from '../../src/main/remote-transfer';

const body = Buffer.from('synthetic karaoke');
const connection = parseRemoteTransferConnection({
  protocol: 'ftps', host: 'music.example.test', username: 'reviewer', password: 'sample password', directory: '/karaoke/',
});
const video = { name: 'Signal Check.mp4', kind: 'file' as const, size: body.byteLength, modified: '2026-12-15' };

test('remote transfer settings reject unscoped paths and unsafe control data', () => {
  assert.equal(connection.directory, '/karaoke');
  assert.equal(connection.port, 21);
  assert.throws(() => parseRemoteTransferConnection({ ...connection, directory: '/karaoke/../guest' }), /absolute remote folder/);
  assert.throws(() => parseRemoteTransferConnection({ ...connection, host: 'ftp://music.example.test' }), /hostname/);
  assert.throws(() => parseRemoteTransferConnection({ ...connection, password: 'password\r\n' }), /username and password/);
  assert.throws(() => parseRemoteTransferConnection({ ...connection, protocol: 'sftp' }), /fingerprint/);
  assert.equal(remoteTransferScope({ ...connection, password: 'rotated password' }), remoteTransferScope(connection));
  assert.notEqual(remoteTransferScope({ ...connection, username: 'different account' }), remoteTransferScope(connection));
});

test('remote library skips symlinks and out-of-root names, then caches a recording atomically', async t => {
  const profile = await mkdtemp(join(tmpdir(), 'booth-transfer-'));
  t.after(() => rm(profile, { recursive: true, force: true }));
  let downloads = 0, listedRevision = video.modified;
  const visited: string[] = [];
  const library = new RemoteTransferLibrary(profile, async () => ({
    async list(path) {
      visited.push(path);
      if (path === '/karaoke') return [
        { ...video, kind: 'directory' as const, name: 'nested' },
        { ...video, kind: 'directory' as const, name: '../elsewhere' },
        { ...video, kind: 'other' as const, name: 'symlink' },
      ];
      assert.equal(path, '/karaoke/nested');
      return [{ ...video, modified: listedRevision }, { ...video, name: 'broken/path.mp4' }];
    },
    async download(path, destination: Writable) {
      assert.equal(path, '/karaoke/nested/Signal Check.mp4');
      downloads++;
      destination.end(body);
      await finished(destination);
    },
    close() {},
  }));
  const scanned = await library.scan(connection);
  assert.equal(scanned.length, 1);
  assert.deepEqual(visited, ['/karaoke', '/karaoke/nested']);
  const file = scanned[0];
  await assert.rejects(library.materialize(connection, { ...file, path: '/elsewhere/Signal Check.mp4' }), /Refresh/);
  listedRevision = 'changed';
  await assert.rejects(library.materialize(connection, file), /changed on the server/);
  assert.equal(downloads, 0);
  listedRevision = video.modified;
  const target = await library.materialize(connection, file);
  assert.deepEqual(await readFile(target), body);
  assert.equal(await library.materialize(connection, file), target);
  assert.equal(downloads, 1);
  const directory = join(profile, 'remote-transfer-cache');
  await writeFile(join(directory, 'unrelated.mp4'), 'do not clear');
  assert.deepEqual(await library.clearCache(), { count: 1, bytes: body.byteLength });
  assert.deepEqual(await readdir(directory), ['unrelated.mp4']);
});

test('a truncated remote response is never published in the playback cache', async t => {
  const profile = await mkdtemp(join(tmpdir(), 'booth-transfer-'));
  t.after(() => rm(profile, { recursive: true, force: true }));
  const library = new RemoteTransferLibrary(profile, async () => ({
    async list() { return [video]; },
    async download(_path, destination) { destination.end(body.subarray(0, -1)); await finished(destination); },
    close() {},
  }));
  const [file] = await library.scan(connection);
  await assert.rejects(library.materialize(connection, file), /ended early/);
  assert.deepEqual(await readdir(join(profile, 'remote-transfer-cache')), []);
});

const attrs = { mode: 0o100644, uid: 1, gid: 1, atime: 1_792_000_000, mtime: 1_792_000_000, size: body.byteLength };
const stubDirectory = { filename: video.name, longname: video.name, attrs };
const dirHandle = Buffer.from('directory'), fileHandle = Buffer.from('recording');
function simpleSftp(sftp: SFTPWrapper) {
  let returnedList = false;
  sftp.on('REALPATH', (id, path) => sftp.name(id, [{ filename: path, longname: path, attrs }]));
  sftp.on('OPENDIR', id => { returnedList = false; sftp.handle(id, dirHandle); });
  sftp.on('READDIR', id => {
    if (returnedList) return sftp.status(id, utils.sftp.STATUS_CODE.EOF);
    returnedList = true;
    sftp.name(id, [stubDirectory]);
  });
  sftp.on('OPEN', id => sftp.handle(id, fileHandle));
  sftp.on('FSTAT', id => sftp.attrs(id, attrs));
  sftp.on('READ', (id, _handle, offset, length) => {
    if (offset >= body.byteLength) return sftp.status(id, utils.sftp.STATUS_CODE.EOF);
    sftp.data(id, body.subarray(offset, offset + length));
  });
  sftp.on('CLOSE', id => sftp.status(id, utils.sftp.STATUS_CODE.OK));
}

test('verified SFTP handshake, directory scan and download through a disposable loopback server', async t => {
  const profile = await mkdtemp(join(tmpdir(), 'booth-transfer-'));
  t.after(() => rm(profile, { recursive: true, force: true }));
  const { privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'pkcs1', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
  });
  const key = utils.parseKey(privateKey);
  if (key instanceof Error || Array.isArray(key)) throw new Error('Could not create the synthetic host key.');
  const publicKey = key.getPublicSSH();
  assert.ok(publicKey);
  const fingerprint = 'SHA256:' + createHash('sha256').update(publicKey).digest('base64').replace(/=$/u, '');
  const server = new Server({ hostKeys: [privateKey] }, client => {
    client.on('error', () => {});
    client.on('authentication', context => {
      if (context.method === 'password' && context.username === 'reviewer' && context.password === 'synthetic') context.accept();
      else context.reject();
    });
    client.on('ready', () => client.on('session', accept => {
      accept().on('sftp', approve => simpleSftp(approve()));
    }));
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => new Promise<void>(resolve => { server.close(() => resolve()); }));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const sftp = parseRemoteTransferConnection({
    protocol: 'sftp', host: '127.0.0.1', port: address.port, username: 'reviewer',
    password: 'synthetic', directory: '/karaoke', hostKeyFingerprint: fingerprint,
  });
  const library = new RemoteTransferLibrary(profile);
  const wrongKey = 'SHA256:' + Buffer.alloc(32).toString('base64').replace(/=$/u, '');
  await assert.rejects(library.scan({ ...sftp, hostKeyFingerprint: wrongKey }), /host key did not match/);
  const files: RemoteTransferFile[] = await library.scan(sftp);
  assert.equal(files.length, 1);
  assert.equal(files[0].name, video.name);
  assert.deepEqual(await readFile(await library.materialize(sftp, files[0])), body);
});
