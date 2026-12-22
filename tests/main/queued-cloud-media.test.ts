import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { QueuedCloudMedia, QueuedMediaPreparation, type CloudRecording, type PreparedCloudMedia } from '../../src/main/queued-cloud-media';

const revision = '0'.repeat(64);
const drive: CloudRecording = { versionId: 'drive', source: { provider: 'google-drive', contentRevision: revision,
  libraryId: revision, fileId: revision } };
const ftp: CloudRecording = { versionId: 'ftp', source: { provider: 'ftp', contentRevision: revision,
  libraryId: revision, fileId: revision } };
const dropbox: CloudRecording = { versionId: 'dropbox', source: { provider: 'dropbox', accountScope: revision,
  folderId: 'id:folder', fileId: 'id:file' } };
const sample = (id: string): PreparedCloudMedia => ({
  media: { id, path: 'fixture.mp4', fingerprint: 'verified' },
  identity: { dev: 1, ino: 2, size: 100, mtimeMs: 3, ctimeMs: 4 },
});

function rehearsal() {
  const loads: { id: string; signal: AbortSignal; resolve: () => void; reject: (reason: Error) => void }[] = [];
  const reports: { id: string; message: unknown }[] = [];
  const queue = new QueuedCloudMedia(({ versionId }, signal) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    loads.push({ id: versionId, signal, resolve: () => resolve(sample(versionId)), reject });
  }), () => {}, ({ versionId }, message) => reports.push({ id: versionId, message }));
  return { queue, loads, reports };
}

test('Play shares the staged cloud preparation and reuses its verified file', async () => {
  const { queue, loads } = rehearsal();
  queue.reconcile([dropbox, drive, ftp], 'dropbox');
  const signal = new AbortController().signal;
  const play = queue.forPlayback(dropbox, signal);
  await setImmediate();
  assert.deepEqual(loads.map(load => load.id), ['dropbox']);
  assert.deepEqual(queue.preparingIds(), ['dropbox', 'drive', 'ftp']);
  loads[0].resolve();
  assert.deepEqual(await play, sample('dropbox'));
  assert.deepEqual(await queue.forPlayback(dropbox, signal), sample('dropbox'));
  assert.deepEqual(loads.map(load => load.id), ['dropbox', 'drive']);
  assert.deepEqual(queue.retainedIds(), new Set(['dropbox', 'drive', 'ftp']));
  await queue.close();
});

test('a staged request preempts a speculative download and reports a genuine failure once', async () => {
  const { queue, loads, reports } = rehearsal();
  queue.reconcile([drive]);
  await setImmediate();
  queue.reconcile([ftp, drive], 'ftp');
  await setImmediate();
  assert.equal(loads[0].signal.aborted, true);
  assert.deepEqual(loads.map(load => load.id), ['drive', 'ftp']);
  const error = new Error('fixture read failure');
  loads[1].reject(error);
  await setImmediate();
  assert.deepEqual(queue.status(ftp), { phase: 'failed', error });
  assert.deepEqual(reports, [{ id: 'ftp', message: error }]);
  assert.deepEqual(loads.map(load => load.id), ['drive', 'ftp', 'drive']);
  queue.reconcile([ftp, drive], 'ftp');
  await setImmediate();
  assert.deepEqual(loads.map(load => load.id), ['drive', 'ftp', 'drive']);
  await queue.close();
});

test('removing an FTP candidate clears its in-flight preparation before deleting cache files', async () => {
  const { queue, loads, reports } = rehearsal();
  queue.reconcile([ftp, drive]);
  await setImmediate();
  queue.reconcile([drive]);
  await queue.resetProvider('ftp');
  assert.equal(loads[0].signal.aborted, true);
  assert.equal(queue.status(ftp), undefined);
  assert.deepEqual(loads.map(load => load.id), ['ftp', 'drive']);
  assert.equal(reports.length, 0);
  await queue.close();
});


test('native kit preparation can release stale ready assets before refreshing', async () => {
  const recording = { versionId: 'kit', fingerprint: 'old' };
  let calls = 0;
  const queue = new QueuedMediaPreparation(async () => ({ attempt: ++calls }), () => {}, () => {},
    (item: typeof recording) => JSON.stringify([item.versionId, item.fingerprint]), () => 'kit');
  const signal = new AbortController().signal;
  queue.reconcile([recording]);
  assert.deepEqual(await queue.forPlayback(recording, signal), { attempt: 1 });
  assert.deepEqual(queue.readyValues(), [{ attempt: 1 }]);
  queue.invalidate(recording);
  assert.deepEqual(queue.readyValues(), []);
  assert.deepEqual(await queue.forPlayback(recording, signal, true), { attempt: 2 });
  assert.deepEqual(queue.readyValues(), [{ attempt: 2 }]);
  await queue.close();
});
