import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server as TcpServer, type Socket } from 'node:net';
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
  const interrupted = join(directory, '.download-Ab12Cd');
  await mkdir(interrupted);
  await writeFile(join(interrupted, 'video.part'), body.subarray(0, 2));
  assert.deepEqual(await library.clearCache(), { count: 2, bytes: body.byteLength + 2 });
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

async function listen(server: TcpServer): Promise<number> {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  return address.port;
}

function fakeFtp(control: Socket) {
  let transfer: { server: TcpServer; socket: Promise<Socket> } | undefined;
  let buffer = '', commands = Promise.resolve();
  const reply = (line: string) => { if (!control.destroyed) control.write(line + '\r\n'); };
  const run = async (line: string) => {
    const [command, argument] = line.split(' ', 2);
    switch (command) {
      case 'USER': reply('331 Password required'); return;
      case 'PASS': reply(argument === 'synthetic' ? '230 Signed in' : '530 Invalid password'); return;
      case 'FEAT': reply('211-Features\r\n MLST type;size;modify;\r\n211 End'); return;
      case 'OPTS': case 'TYPE': case 'STRU': reply('200 Accepted'); return;
      case 'EPSV': {
        const server = createServer();
        const socket = new Promise<Socket>(resolve => server.once('connection', resolve));
        transfer = { server, socket };
        reply(`229 Entering Extended Passive Mode (|||${await listen(server)}|)`);
        return;
      }
      case 'MLSD': case 'RETR': {
        assert.ok(transfer);
        const { server, socket } = transfer;
        const destination = await socket;
        const payload = command === 'MLSD'
          ? `type=file;size=${body.byteLength};modify=20261215110000; ${video.name}\r\n` : body;
        reply('150 Transfer starting');
        destination.end(payload, () => { server.close(); reply('226 Transfer complete'); });
        transfer = undefined;
        return;
      }
      case 'QUIT': reply('221 Done'); control.end(); return;
      default: reply('502 Command not implemented');
    }
  };
  control.setEncoding('utf8');
  control.on('error', () => {});
  control.on('data', chunk => {
    buffer += chunk;
    const lines = buffer.split('\r\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) commands = commands.then(() => run(line)).catch(() => control.destroy()).then(() => {});
  });
  control.once('close', () => transfer?.server.close());
  reply('220 Disposable FTP server');
}

test('explicit plain FTP scans and caches a video through a disposable loopback server', async t => {
  const profile = await mkdtemp(join(tmpdir(), 'booth-transfer-'));
  t.after(() => rm(profile, { recursive: true, force: true }));
  const server = createServer(fakeFtp);
  const port = await listen(server);
  t.after(() => new Promise<void>(resolve => { server.close(() => resolve()); }));
  const ftp = parseRemoteTransferConnection({
    protocol: 'ftp', host: '127.0.0.1', port, username: 'reviewer', password: 'synthetic', directory: '/karaoke',
  });
  const library = new RemoteTransferLibrary(profile);
  await assert.rejects(library.scan({ ...ftp, protocol: 'ftps' }), /could not read the remote library/);
  const files = await library.scan(ftp);
  assert.equal(files.length, 1);
  assert.equal(files[0].name, video.name);
  assert.deepEqual(await readFile(await library.materialize(ftp, files[0])), body);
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
