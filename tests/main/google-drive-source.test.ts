import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, relative } from 'node:path';
import test from 'node:test';
import { googleDriveFileAtPath, resolveGoogleDriveSelection, scanGoogleDrive, supportsGoogleDriveDesktop } from '../../src/main/google-drive-source';

async function setup(t: { after(cleanup: () => Promise<void>): void }) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'booth-drive-source-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const mount = join(root, 'Drive'), directory = join(mount, 'My Drive', 'Karaoke');
  await mkdir(directory, { recursive: true });
  return { root, mount, directory };
}

const folderLink = (target: string, path: string) => symlink(target, path, process.platform === 'win32' ? 'junction' : 'dir');

test('Drive scan follows nested shared-folder links once while keeping unrelated links and the target store out', async t => {
  const { root, mount, directory } = await setup(t);
  const targets = join(mount, '.shortcut-targets-by-id');
  const shared = join(targets, 'shared-1'), linkedAgain = join(targets, 'shared-2');
  const other = join(targets, 'not-linked'), outside = join(root, 'outside');
  const sibling = join(mount, 'My Drive', 'different library');
  for (const folder of [join(shared, 'Nested'), linkedAgain, other, outside, sibling]) await mkdir(folder, { recursive: true });

  await writeFile(join(directory, 'Local.mp4'), 'local bytes');
  await writeFile(join(shared, 'Nested', 'Shared track.MP4'), 'shared bytes');
  await writeFile(join(linkedAgain, 'Second shared track.mp4'), 'more shared bytes');
  await writeFile(join(other, 'Unlinked.mp4'), 'unlinked bytes');
  await writeFile(join(outside, 'Private.mp4'), 'outside bytes');
  await writeFile(join(sibling, 'Wrong folder.mp4'), 'sibling bytes');
  await folderLink(shared, join(directory, 'Shared folder'));
  await folderLink(directory, join(shared, 'Cycle'));
  await folderLink(outside, join(directory, 'Outside the drive'));
  for (const [parent, name] of [[directory, 'Same target.lnk'], [directory, 'Unrelated target.lnk'], [shared, 'Second target.lnk'],
    [shared, 'Broken target.lnk']]) await writeFile(join(parent, name), 'shortcut placeholder');
  const targetsByName = new Map([
    ['Same target.lnk', shared], ['Unrelated target.lnk', sibling], ['Second target.lnk', linkedAgain],
    ['Broken target.lnk', join(targets, 'gone')],
  ]);
  const readShortcut = (path: string) => targetsByName.get(basename(path)) ?? null;
  const result = await scanGoogleDrive({ directory, mount }, undefined, { readShortcut });
  assert.deepEqual(result.files.map(file => file.name), ['Local.mp4', 'Second shared track.mp4', 'Shared track.MP4']);
  assert.deepEqual(result.files.map(file => relative(mount, file.path)), [
    join('My Drive', 'Karaoke', 'Local.mp4'),
    join('.shortcut-targets-by-id', 'shared-2', 'Second shared track.mp4'),
    join('.shortcut-targets-by-id', 'shared-1', 'Nested', 'Shared track.MP4'),
  ]);
  assert.equal(result.skippedUnavailable, 3);
  assert.equal(new Set(result.files.map(file => file.id)).size, 3);
  assert.ok(result.files.every(file => /^[0-9a-f]{64}$/.test(file.id)));

  await writeFile(join(linkedAgain, 'Second shared track.mp4'), 'updated content with a different size');
  await utimes(join(linkedAgain, 'Second shared track.mp4'), new Date(), new Date(1_700_000_000_000));
  const refreshed = await scanGoogleDrive({ directory, mount }, undefined, { readShortcut });
  assert.deepEqual(refreshed.files.map(file => file.id), result.files.map(file => file.id));
  assert.notEqual(refreshed.files[1].revision, result.files[1].revision);
  assert.equal(refreshed.files[0].revision, result.files[0].revision);
});

test('Drive rejects paths outside the mount, noncanonical file paths and unavailable or cancelled scans', async t => {
  const { root, mount, directory } = await setup(t);
  const media = join(directory, 'Recording.mp4');
  await writeFile(media, 'not read by the scanner');
  const before = await googleDriveFileAtPath(mount, media);
  assert.ok(before.size > 0);
  const alias = join(directory, 'Alias');
  await folderLink(directory, alias);
  await assert.rejects(googleDriveFileAtPath(mount, join(alias, 'Recording.mp4')), /moved or is unavailable/);
  await assert.rejects(googleDriveFileAtPath(mount, join(root, 'outside.mp4')), /moved or is unavailable/);
  await assert.rejects(scanGoogleDrive({ directory, mount }, AbortSignal.abort(new Error('cancelled'))), /cancelled/);
  await assert.rejects(scanGoogleDrive({ directory: join(root, 'missing'), mount }), /folder is unavailable/);
});

test('Windows derives the Drive mount from an explicitly chosen My Drive folder', { skip: process.platform !== 'win32' }, async t => {
  const { mount, directory } = await setup(t);
  assert.deepEqual(await resolveGoogleDriveSelection(directory), { directory, mount });
  assert.deepEqual(await resolveGoogleDriveSelection(mount), { directory: mount, mount });
  assert.equal(supportsGoogleDriveDesktop('darwin'), true);
  assert.equal(supportsGoogleDriveDesktop('linux'), false);
});
