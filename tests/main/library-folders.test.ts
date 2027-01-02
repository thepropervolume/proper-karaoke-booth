import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { mkdtemp, mkdir, writeFile, rm, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, basename } from 'node:path';
import { importedDirectoryId } from '../../src/main/imported-playlists';
import { LibraryFolders, pathKey } from '../../src/main/library-folders';
import { ImportJob } from '../../src/main/import-job';
import { createInitialState } from '../../src/domain';
import { BUILTIN_IMPORT_TEMPLATES } from '../../src/domain/metadata';
import { refreshFilenameMetadata } from '../../src/main/metadata-preview';

test('a later scan finds new songs, including subfolders, without reimporting known or removed paths', async t => {
  const profile = await mkdtemp(join(tmpdir(),'booth-folders-'));
  t.after(() => rm(profile,{recursive:true,force:true}));
  const root = join(profile,'Library'), nested = join(root,'Set'), removed = join(root,'Hidden');
  await mkdir(nested,{recursive:true}); await mkdir(removed);
  const registry = new LibraryFolders(profile,'show');
  await registry.remember(root);
  const known = join(root,'Existing.mp4'), skipped = join(root,'Old.mp4');
  await registry.forget(skipped); await registry.forget(removed);
  const restored = await new LibraryFolders(profile,'show').load();
  assert.deepEqual(restored.paths(),[root]);
  assert.deepEqual((await new LibraryFolders(profile,'another').load()).paths(),[]);
  const added = join(nested,'New Artist - Foregone.mp4');
  for (const path of [known, skipped, added, join(removed,'Song.mp4')]) await writeFile(path,'fixture');
  const found:string[] = [];
  const job = new ImportJob(path => { found.push(basename(path)); return {outcome:'imported'}; });
  job.start('folder', restored.paths(), path => pathKey(path) === pathKey(known) || restored.skip(path));
  assert.equal((await job.wait())?.imported,1);
  assert.deepEqual(found,[basename(added)]);
  assert.equal(restored.skip(join(root,'Hidden extra','Song.mp4')),false);
  await restored.forget(root);
  assert.deepEqual((await new LibraryFolders(profile,'show').load()).paths(),[]);
});

test('legacy roots require a canonical folder hash, ignore lookalikes and use original lyric source paths', async t => {
  const profile = await mkdtemp(join(tmpdir(),'booth-recover-'));
  t.after(() => rm(profile,{recursive:true,force:true}));
  const root = join(profile,'Songbook');
  await mkdir(join(root,'Sub'),{recursive:true});
  const files = [
    {id:'one',path:join(profile,'cache','video.mp4'),sourcePath:join(root,'Sub','Song.lrc')},
    {id:'two',path:join(profile,'Songbook2','Song.mp4'),sourcePath:null},
  ];
  const folders = new LibraryFolders(profile,'show');
  await folders.recover(files,new Set(['Songbook']));
  assert.deepEqual(folders.paths(),[]);
  const hashes = new Set([importedDirectoryId(await realpath(root))]);
  await folders.recover(files,hashes);
  assert.deepEqual(folders.paths(),[root]);
  assert.deepEqual(folders.groups(files).map(g=>[g.label,g.ids]),[['Songbook',['one']],['Other files',['two']]]);
  // A recently added child should not mask a matching older parent.
  const combined = new LibraryFolders(profile,'combined');
  await combined.remember(join(root, 'Sub'));
  await combined.recover(files, hashes);
  assert.deepEqual(combined.paths(), [join(root, 'Sub'), root]);
  await folders.forget(root);
  await folders.recover(files,hashes);
  assert.deepEqual(folders.paths(),[]);
});

test('one explicit refresh reapplies saved templates once across all eligible recordings', () => {
  const state = createInitialState('show','host');
  state.versions = ['mp4','tpvkit','cdg','lrc','zip','removed'].map(id => ({
    id,title:'Before',artist:'Unknown',rating:'clean', ...(id === 'removed' ? {removedFromLibrary:true as const} : {}),
  }));
  const media = (id:string) => ({path:join('Songs','PVOL-0123 - Band - Foregone.' + (id === 'removed' ? 'mp4' : id))});
  const refreshed = refreshFilenameMetadata(state,media,BUILTIN_IMPORT_TEMPLATES,'artist-title');
  assert.equal(refreshed.updated,4);
  assert.equal(refreshed.state.revision,state.revision + 1);
  assert.equal(state.versions[0].title,'Before');
  assert.deepEqual(refreshed.state.versions.map(v=>v.title),['Foregone','Foregone','Foregone','Foregone','Before','Before']);
  assert.equal(refreshFilenameMetadata(refreshed.state,media,BUILTIN_IMPORT_TEMPLATES,'artist-title').state,refreshed.state);
});
