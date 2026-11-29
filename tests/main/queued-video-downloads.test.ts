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
 assert.equal(queue.snapshot().failures[0].versionId,'a');queue.enqueue('a',true);await queue.idle();assert.deepEqual(calls,['a','b','a']);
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
