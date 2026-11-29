import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { cacheUsage, trashKaraokeNerdsCache } from '../../src/main/media-cache-inventory';

const mp4 = Buffer.concat([Buffer.from([0,0,0,24]), Buffer.from('ftypisom0000cache-fixture')]);
const videoId = 'M7lc1UVf-VE';
const fingerprint = createHash('sha256').update(mp4).digest('hex');
async function fixture(action: (root: string) => Promise<void>) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'karabooth-cache-inventory-')));
  try { await action(root); } finally { await rm(root, { recursive: true, force: true }); }
}
async function put(path: string, data: string | Buffer) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, data);
}
async function putVideo(path: string, data = mp4) {
  await put(path, data);
  await put(path + '.tpv.json', JSON.stringify({ format: 1, provider: 'youtube', videoId, fingerprint }));
}

test('cache usage measures completed managed media and ignores staging files and arbitrary videos', async () => fixture(async root => {
  const paths = { videos: join(root, 'video'), karaFun: join(root, 'karafun'), partyTyme: join(root, 'partytyme') };
  const artist = join(paths.videos, 'karaokenerds', 'Brands', 'TPV', 'Artist');
  await putVideo(join(artist, 'Song.mp4'));
  await putVideo(join(paths.videos, 'youtube', 'Artist', 'Song.mp4'));
  await putVideo(join(artist, '.tpv-youtube-Part01', 'video.mp4'));
  await put(join(artist, 'Personal.mp4'), mp4);
  await put(join(paths.karaFun, 'a'.repeat(64), 'catalog-1-current.kit'), 'kit');
  const partyVideo = join(paths.partyTyme, 'b'.repeat(64), '1.mp4');
  await put(partyVideo, mp4);
  await put(partyVideo + '.json', JSON.stringify({ bytes: mp4.length, contentKey: 'fixture', fingerprint }));
  await put(join(paths.partyTyme, 'b'.repeat(64), '.2-failed.mp4'), mp4);
  const alias = join(paths.videos, 'youtube', 'Alias');
  await symlink(artist, alias, process.platform === 'win32' ? 'junction' : 'dir');
  assert.deepEqual(await cacheUsage(paths), { bytes: mp4.length * 3 + 3, videos: 3, lyricKits: 1, partial: false });
}));

test('only verified owned candidates move to Trash and newly protected paths are rechecked', async () => fixture(async root => {
  const folder = join(root, 'karaokenerds', 'Brands', 'TPV', 'Artist');
  const owned = join(folder, 'Ready.mp4'), protectedFile = join(folder, 'Held.mp4');
  const changed = join(folder, 'Changed.mp4'), outside = join(root, 'Personal.mp4');
  await putVideo(owned);
  await putVideo(protectedFile);
  await putVideo(changed, Buffer.from('replaced host file'));
  await putVideo(outside);
  const trashCalls: string[] = [];
  let protectedChecks = 0;
  const result = await trashKaraokeNerdsCache(root,
    [owned, protectedFile, changed, outside].map(path => ({ path, videoId, fingerprint })),
    path => path !== protectedFile || ++protectedChecks === 1,
    async path => { trashCalls.push(path); });
  assert.deepEqual(result, { moved: 1, kept: 2, failed: 0 });
  assert.deepEqual(trashCalls, [owned, owned + '.tpv.json']);
  assert.equal(await readFile(changed, 'utf8'), 'replaced host file');
}));
