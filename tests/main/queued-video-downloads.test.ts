import {test} from 'node:test';
import assert from 'node:assert/strict';
import {QueuedVideoDownloads} from '../../src/main/queued-video-downloads';
import type {YouTubeDownloadProgress} from '../../src/main/youtube-download';
const finished=(id:string,cleanupNeeded=false):YouTubeDownloadProgress=>({id,versionId:id,videoId:'abcdefghijk',phase:cleanupNeeded?'failed':'completed',percent:100,message:'Result',cleanupNeeded});
const turn=()=>new Promise(resolve=>setImmediate(resolve));
test('dispatch begins immediately, runs serially, deduplicates, and follows reordered future requests',async()=>{
 const started:string[]=[],release:(()=>void)[]=[];
 const queue=new QueuedVideoDownloads(async id=>{started.push(id);await new Promise<void>(resolve=>release.push(resolve));return finished(id);});
 queue.reconcile(['a','b','c','a']);assert.deepEqual(started,['a']);assert.deepEqual(queue.snapshot().pendingVersionIds,['b','c']);
 queue.reconcile(['c','a','b']);assert.deepEqual(queue.snapshot().pendingVersionIds,['c','b']);
 release.shift()!();await turn();assert.deepEqual(started,['a','c']);
 queue.reconcile(['c','a']);release.shift()!();await queue.idle();assert.deepEqual(started,['a','c']);
 queue.reconcile(['a','c']);await queue.idle();assert.equal(started.length,2);
});
test('ordinary failures retain retry diagnostics and permit other videos without a retry loop',async()=>{
 const calls:string[]=[];const queue=new QueuedVideoDownloads(async id=>{calls.push(id);if(id==='a')throw new Error('Install yt-dlp in Preferences.');return finished(id);});
 queue.reconcile(['a','b']);await queue.idle();queue.reconcile(['a','b']);await queue.idle();assert.deepEqual(calls,['a','b']);
 assert.equal(queue.snapshot().failures[0].versionId,'a');
 assert.equal(queue.enqueue('a'), false, 'Play does not retry an attempted download.');
 await queue.idle();
 assert.deepEqual(calls,['a','b']);
 assert.equal(queue.enqueue('a',true), true);
 await queue.idle();assert.deepEqual(calls,['a','b','a']);
});
test('a preserved staging folder leaves other downloads and explicit retry available',async()=>{
 const calls:string[]=[];const queue=new QueuedVideoDownloads(async id=>{calls.push(id);return finished(id,id==='a'&&calls.length===1);});
 queue.reconcile(['a','b']);await queue.idle();assert.deepEqual(calls,['a','b']);assert.equal(queue.snapshot().blocked,false);
 assert.deepEqual(queue.snapshot().failures.map(failure=>failure.versionId),['a']);
 queue.enqueue('a',true);await queue.idle();assert.deepEqual(calls,['a','b','a']);
 await queue.shutdown();assert.deepEqual(queue.snapshot().pendingVersionIds,[]);
});

test('retiring a cached video allows it to download on its next request in the same launch', async () => {
  const calls: string[] = [];
  const queue = new QueuedVideoDownloads(async id => { calls.push(id); return finished(id); });
  assert.equal((await queue.enqueueBackground('cached', new AbortController().signal))?.phase, 'completed');
  await queue.idle();
  queue.reconcile(['cached']);
  await queue.idle();
  assert.deepEqual(calls, ['cached']);
  queue.forgetRetiredCache('cached');
  queue.reconcile(['cached']);
  await queue.idle();
  assert.deepEqual(calls, ['cached', 'cached']);
});

test('bulk cache waits behind show picks and deduplicates a copy promoted to the show queue', async () => {
  const calls: string[] = [], release: (() => void)[] = [];
  const queue = new QueuedVideoDownloads(async id => {
    calls.push(id);
    await new Promise<void>(resolve => release.push(resolve));
    return finished(id);
  });
  queue.reconcile(['first']);
  const batch = queue.enqueueBackground('cached', new AbortController().signal);
  queue.reconcile(['first', 'second', 'cached']);
  assert.deepEqual(calls, ['first']);
  release.shift()!();
  await turn();
  assert.deepEqual(calls, ['first', 'second']);
  release.shift()!();
  await turn();
  assert.deepEqual(calls, ['first', 'second', 'cached']);
  release.shift()!();
  assert.equal((await batch)?.phase, 'completed');
  await queue.idle();
  assert.equal(calls.length, 3);
});

test('stopping a waiting bulk job leaves the live show queue alone', async () => {
  const calls: string[] = [], stop = new AbortController();
  let release!: () => void;
  const queue = new QueuedVideoDownloads(async id => {
    calls.push(id);
    await new Promise<void>(resolve => { release = resolve; });
    return finished(id);
  });
  queue.reconcile(['show']);
  const batch = queue.enqueueBackground('waiting', stop.signal);
  stop.abort();
  assert.equal(await batch, null);
  release();
  await queue.idle();
  assert.deepEqual(calls, ['show']);
});

test('background-only cache activity stays out of foreground status and reuses an in-flight attempt when requested', async () => {
  const calls: string[] = [];
  let finish!: () => void;
  const queue = new QueuedVideoDownloads(async id => {
    calls.push(id);
    await new Promise<void>(resolve => { finish = resolve; });
    return finished(id);
  });
  const batch = queue.enqueueBackground('in-cache', new AbortController().signal);
  assert.equal(queue.snapshot().activeBackground, true);
  assert.equal(queue.isBackground('in-cache'), true);
  queue.reconcile(['in-cache']);
  assert.equal(queue.snapshot().activeBackground, false, 'The same download becomes visible when a singer requests it.');
  assert.equal(queue.enqueue('in-cache'), true);
  assert.deepEqual(calls, ['in-cache']);
  finish();
  assert.equal((await batch)?.phase, 'completed');
  await queue.idle();
  assert.equal(queue.isBackground('in-cache'), false);
  assert.deepEqual(calls, ['in-cache']);
});

test('a bulk-only failure stays in the batch until the video is requested for the show', async () => {
  const queue = new QueuedVideoDownloads(async id => finished(id, true));
  await queue.enqueueBackground('batch-only', new AbortController().signal);
  await queue.idle();
  assert.equal(queue.isBackground('batch-only'), true);
  assert.equal(queue.lastForegroundOutcome(), null);
  assert.deepEqual(queue.snapshot().failures, []);
  queue.reconcile(['batch-only']);
  assert.equal(queue.enqueue('batch-only'), false);
  assert.deepEqual(queue.snapshot().failures, [{ versionId: 'batch-only', message: 'Result' }]);
});

test('a show request preempts a cache-only worker and its batch resumes after the queue drains', async () => {
  const calls: string[] = [];
  const work: { signal: AbortSignal; finish(result: YouTubeDownloadProgress): void }[] = [];
  const queue = new QueuedVideoDownloads((id, signal) => {
    calls.push(id);
    return new Promise(resolve => work.push({ signal, finish: resolve }));
  });
  const batch = queue.enqueueBackground('cache-only', new AbortController().signal);
  queue.reconcile(['first', 'second', 'cache-only']);
  assert.equal(work[0].signal.aborted, true);
  assert.deepEqual(calls, ['cache-only'], 'The next worker waits until cancellation is acknowledged.');
  work[0].finish({ ...finished('cache-only'), phase: 'cancelled' });
  await turn();
  assert.deepEqual(calls, ['cache-only', 'first']);
  assert.deepEqual(queue.snapshot().pendingVersionIds, ['second', 'cache-only']);
  work[1].finish(finished('first'));
  await turn();
  work[2].finish(finished('second'));
  await turn();
  assert.deepEqual(calls, ['cache-only', 'first', 'second', 'cache-only']);
  work[3].finish(finished('cache-only'));
  assert.equal((await batch)?.phase, 'completed');
  await queue.idle();
  assert.deepEqual(queue.snapshot().failures, []);
});

test('a cache batch stopped while yielding does not resume after the show download', async () => {
  const calls: string[] = [];
  let release!: () => void;
  const stop = new AbortController();
  const queue = new QueuedVideoDownloads(async (id, signal) => {
    calls.push(id);
    if (id === 'cache-only') {
      await new Promise<void>(resolve => { release = resolve; });
      assert.equal(signal.aborted, true);
      return { ...finished(id), phase: 'cancelled' };
    }
    return finished(id);
  });
  const batch = queue.enqueueBackground('cache-only', stop.signal);
  queue.reconcile(['show']);
  stop.abort();
  release();
  await batch;
  await queue.idle();
  assert.deepEqual(calls, ['cache-only', 'show']);
});
