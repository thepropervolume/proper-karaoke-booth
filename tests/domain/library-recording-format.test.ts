import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KARASTUDIO_RELEASE_URL, LIBRARY_RECORDING_FORMATS, libraryRecordingFormat } from '../../src/domain/library-recording-format';

test('classifies native kits and persisted imported file or lyric-pair origins', () => {
  assert.equal(libraryRecordingFormat({ localFormat: 'tpvkit' }), 'tpvkit');
  const formats = [
    ['Track.MP4', 'mp4'],
    ['Track.CDG', 'cdg'],
    ['Track.ZIP', 'cdg-zip'],
    ['Track.lrc', 'lrc'],
    ['Track.flac', 'lrc-flac'],
    ['Track.opus', 'lrc-ogg'],
    ['Track.mp3', 'lyric-pair'],
    ['Track.tpvkit', 'unknown'],
    ['Track', 'unknown'],
    ['Track.mov', 'unknown'],
  ] as const;
  for (const [filename, format] of formats) assert.equal(libraryRecordingFormat({}, filename), format);
  assert.equal(libraryRecordingFormat({ localLyricPairFormat: 'lrc-mp3' }, 'Track.mp3'), 'lrc-mp3');
  assert.equal(libraryRecordingFormat({ localLyricPairFormat: 'lrc-flac' }, 'Track.lrc'), 'lrc-flac');
  assert.equal(libraryRecordingFormat({ localLyricPairFormat: 'cdg' }, 'Track.mp3'), 'cdg');
  assert.equal(LIBRARY_RECORDING_FORMATS.mp4.label, 'Video/MP4');
  assert.equal(libraryRecordingFormat({ localFormat: 'cdg' }, 'Track.zip'), 'cdg-zip');
  assert.equal(libraryRecordingFormat({ localFormat: 'cdg' }, 'Track.CDG'), 'cdg');
  assert.equal(LIBRARY_RECORDING_FORMATS['cdg-zip'].label, 'CDG/MP3');
  assert.equal(LIBRARY_RECORDING_FORMATS['lrc-mp3'].label, 'LRC/MP3');
  assert.equal(LIBRARY_RECORDING_FORMATS['lrc-flac'].label, 'LRC/FLAC');
  assert.equal(libraryRecordingFormat({}), 'unknown');
  assert.ok(LIBRARY_RECORDING_FORMATS.tpvkit.help.includes(KARASTUDIO_RELEASE_URL));
});

test('uses provider-backed format even when an online track has a local playback cache', () => {
  assert.equal(libraryRecordingFormat({ source: { provider: 'karafun', catalog: 'catalog', songId: '123' } }), 'kit');
  assert.equal(libraryRecordingFormat({ source: { provider: 'karafun', catalog: 'community', songId: '456' } }, 'cache.kit'), 'kit');
  assert.equal(libraryRecordingFormat({}, 'local.kit'), 'unknown');
  assert.equal(libraryRecordingFormat({ source: { provider: 'youtube', videoId: 'abcdefghijk', brandSlug: 'karaoke-maker' } }, 'cache.mp4'), 'stream');
  assert.equal(libraryRecordingFormat({ source: { provider: 'partytyme', catalog: 'consumer', videoId: '123' } }), 'stream');
  assert.equal(libraryRecordingFormat({ source: { provider: 'dropbox', fileId: 'file', folderId: 'folder', accountScope: 'account' } }), 'mp4');
  assert.equal(libraryRecordingFormat({ source: { provider: 'google-drive', libraryId: 'library', fileId: 'file', contentRevision: 'revision' } }), 'mp4');
  assert.equal(libraryRecordingFormat({ source: { provider: 'ftp', libraryId: 'library', fileId: 'file', contentRevision: 'revision' } }), 'mp4');
});
