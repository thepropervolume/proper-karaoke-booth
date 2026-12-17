import assert from 'node:assert/strict';
import test from 'node:test';
import { createInitialState, searchableVersions } from '../../src/domain';
import { guestSourceForVersion } from '../../src/domain/source-visibility';
import { validStreamingSource } from '../../src/domain/streaming-source';
import { indexManagedLibrary } from '../../src/main/managed-library-index';

const libraryId = '1'.repeat(64);
const settings = { metadataFormat: 'artist-title' as const, metadataTemplates: ['{DJ Code}-{Track Number} - {Artist} - {Title}'] };
const file = { id: 'a'.repeat(64), name: 'PVOL-0275 - Sample Artist - Sample Pony.mp4', revision: '1' };

test('managed refresh preserves the song ID and edits, and retires only content that changed or disappeared', () => {
  const initial = createInitialState('fixture-show', 'fixture-host');
  const added = indexManagedLibrary(initial, 'google-drive', libraryId, [file], settings);
  const [recording] = added.versions;
  assert.ok(recording && validStreamingSource(recording.source));
  assert.deepEqual([recording.artist, recording.title, recording.djCode, recording.trackNumber], ['Sample Artist', 'Sample Pony', 'PVOL', '0275']);
  assert.equal(guestSourceForVersion(recording), 'local');
  assert.equal(JSON.stringify(recording).includes('.mp4'), false);
  const edited = { ...added, versions: [{ ...recording, title: 'Edited Pony', rating: 'clean' as const }] };
  const unchanged = indexManagedLibrary(edited, 'google-drive', libraryId, [file], settings);
  assert.deepEqual(unchanged.versions, edited.versions);
  const changed = indexManagedLibrary(unchanged, 'google-drive', libraryId, [{ ...file, revision: '2' }], settings);
  assert.equal(changed.versions[0]?.rating, 'unrated');
  assert.equal(changed.versions[0]?.title, 'Edited Pony');
  const lost = indexManagedLibrary(changed, 'google-drive', libraryId, [], settings);
  assert.equal(lost.versions[0]?.removedFromLibrary, true);
  const found = indexManagedLibrary(lost, 'google-drive', libraryId, [{ ...file, revision: '2' }], settings);
  assert.equal(found.versions[0]?.id, recording.id);
  assert.equal(found.versions[0]?.removedFromLibrary, undefined);
});

test('a newer recording in an owned server folder supersedes the same DJ recording on the filesystem', () => {
  const initial = createInitialState('fixture-show', 'fixture-host');
  initial.versions.push({ id: 'older', artist: 'Sample Artist', title: 'Sample Pony', djCode: 'PVOL', trackNumber: '127', rating: 'unrated' });
  const state = indexManagedLibrary(initial, 'ftp', libraryId, [file], settings);
  const newer = state.versions[1]!;
  assert.deepEqual(searchableVersions(state).map(version => version.id), [newer.id]);
  assert.equal(state.versions[0]?.id, 'older');
});
