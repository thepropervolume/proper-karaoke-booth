import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyFilenameMetadata, previewMetadata } from '../../src/main/metadata-preview';
import { createInitialState } from '../../src/domain';
import type { Version } from '../../src/domain';

test('previews existing imports with current templates and never mutates saved metadata', () => {
  const versions: Version[] = [
    { id: 'one', artist: 'PVOL-0428', title: 'Jimmy Eat World - A Praise Chorus', rating: 'unrated' },
    { id: 'two', artist: 'Nada Surf', title: 'Popular', rating: 'unrated' },
    { id: 'remote', artist: 'PVOL-0428', title: 'Jimmy Eat World - A Praise Chorus', rating: 'unrated', source: { provider: 'youtube', videoId: 'abcdefghijk' } },
  ];
  const before = structuredClone(versions);
  const paths: Record<string, string> = { one: 'C:\\songs\\PVOL-0428 - Jimmy Eat World - A Praise Chorus.mp4',
    two: '/songs/Nada Surf/Nada Surf - Popular.mp4', remote: '/songs/PVOL-0428 - Jimmy Eat World - A Praise Chorus.mp4' };
  const proposals = previewMetadata(versions, id => paths[id] ? { path: paths[id] } : undefined,
    ['${DJ Code}-${Track Number} - ${Artist} - ${Title}', '${Artist}/${Artist} - ${Title}'], 'artist-title');
  assert.equal(proposals.length, 1);
  assert.equal(proposals[0].id, 'one');
  assert.equal(proposals[0].filename, 'PVOL-0428 - Jimmy Eat World - A Praise Chorus.mp4');
  assert.deepEqual(proposals[0].fields, [
    { name: 'Artist', before: 'PVOL-0428', after: 'Jimmy Eat World' },
    { name: 'Title', before: 'Jimmy Eat World - A Praise Chorus', after: 'A Praise Chorus' },
    { name: 'DJ Code', before: '', after: 'PVOL' }, { name: 'Track Number', before: '', after: '0428' },
  ]);
  assert.match(proposals[0].token, /^[a-f0-9]{64}$/);
  assert.deepEqual(versions, before);
});

test('applies custom fields even when artist/title are unchanged, and declines stale reviewed values', () => {
  const version: Version = { id: 'one', artist: 'Jank Wagoons', title: 'Soggy Fries', rating: 'unrated' };
  const state = { ...createInitialState('show', 'host'), versions: [version] };
  const media = () => ({ path: 'C:/music/Indie/PVOL-0123 - Jank Wagoons - Soggy Fries.mp4' });
  const templates = ['${Genre}/${DJ Code}-${Track Number} - ${Artist} - ${Track Name}'];
  const [item] = previewMetadata(state.versions, media, templates, 'artist-title');
  const selected = [{ id: item.id, token: item.token }];
  const applied = applyFilenameMetadata(state, selected, media, templates, 'artist-title');
  assert.deepEqual(applied.result, { updated: 1, failedIds: [] });
  assert.deepEqual(applied.state.versions[0].metadataFields, [{ name: 'Genre', value: 'Indie' }]);
  assert.equal(applied.state.versions[0].trackNumber, '0123');
  assert.equal(applied.state.versions[0].djCode, 'PVOL');
  assert.equal(applied.state.revision, state.revision + 1);
  assert.deepEqual(applyFilenameMetadata(applied.state, selected, media, templates, 'artist-title').result, { updated: 0, failedIds: ['one'] });
  const changed = { ...state, versions: [{ ...version, title: 'Manual edit' }] };
  assert.equal(applyFilenameMetadata(changed, selected, media, templates, 'artist-title').state, changed);
  assert.equal(applyFilenameMetadata(state, selected, media, ['${DJ Code}-${Track Number} - ${Artist} - ${Track Name}'], 'artist-title').state, state);
});

test('directory templates and repeated placeholders must match before proposing an edit', () => {
  const versions: Version[] = [{ id: 'one', artist: 'Old', title: 'Old title', rating: 'unrated' },
    { id: 'two', artist: 'Other', title: 'Old title', rating: 'unrated' }];
  const paths: Record<string, string> = { one: '/songs/Nada Surf/NADA SURF - Popular.mp4', two: '/songs/Queen/Nada Surf - Popular.mp4' };
  const result = previewMetadata(versions, id => ({ path: paths[id] }), ['${Artist}/${Artist} - ${Title}'], 'artist-title');
  assert.equal(result.length, 1); assert.equal(result[0].artist, 'Nada Surf'); assert.equal(result[0].title, 'Popular');
});
