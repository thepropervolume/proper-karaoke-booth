import { test } from 'node:test';
import assert from 'node:assert/strict';
import { undatedLocalResultIds } from '../../src/renderer/SongResults';
import { unifiedSongResults, RESULT_PROVIDER_COLORS, RESULT_PROVIDER_INK } from '../../src/renderer/unified-song-results';
import type { KaraFunSearchReply } from '../../src/domain/karafun';
import { createInitialState } from '../../src/domain';
import { unifiedLibrary, type LibraryCatalogTrack } from '../../src/domain/unified-library';
import { emptyYouTubeSearchCounts, type YouTubeSearchResult, type YouTubeKaraokeSong } from '../../src/domain/youtube-search';
const reply: KaraFunSearchReply = { status: 'ok', searchId: 'receipt', songs: [
  { catalog: 'catalog', songId: '123', title: 'Provider Title', artist: 'Provider Artist', durationSeconds: 200, explicit: false },
  { catalog: 'community', songId: '123', title: 'Another Recording', artist: 'Same Artist', durationSeconds: 210, explicit: null },
] };

test('retired Singa browser references stay hidden without hiding playable search results', () => {
  const recording = { id: 'singa-1', title: 'Wonderwall', artist: 'Oasis', rating: 'unrated' as const,
    source: { provider: 'singa' as const, songUrl: 'https://singa.com/en/artists/oasis/wonderwall/abc12/' } };
  const search = youtube([{ videoId: 'Discovery01', title: 'Wonderwall', artist: 'Oasis' }]);
  const options = { karaFunConnected: false, sort: 'import-oldest' as const, youtube: search };
  const rows = unifiedSongResults([recording, { ...recording, id: 'singa-2' }], new Set(['singa-1', 'singa-2']), options);
  assert.deepEqual(rows.map(row => [row.id, row.resultProvider, row.persisted]), [
    ['youtube-search:Discovery01', 'youtube', false],
  ]);
  const hidden = unifiedSongResults([recording], new Set(['singa-1']), { ...options, sourceVisibility: { singa: false } });
  assert.deepEqual(hidden.map(row => row.id), ['youtube-search:Discovery01']);
});

test('authenticated Party Tyme results use queueable rows and hide when signed out',()=>{
  const partyTyme={status:'ok' as const,searchId:'party-receipt',songs:[{videoId:'34962',title:'Wonderwall',artist:'Oasis',durationSeconds:258,explicit:null}]};
  const connected=unifiedSongResults([],new Set(),{karaFunConnected:false,partyTymeConnected:true,partyTyme,sort:'import-oldest'});
  assert.equal(connected.length,1);assert.deepEqual(connected[0].partyTymeReceipt,{searchId:'party-receipt',videoId:'34962'});assert.equal(connected[0].resultProvider,'partytyme');
  const signedOut=unifiedSongResults(connected,new Set(),{karaFunConnected:false,partyTymeConnected:false,partyTyme,sort:'import-oldest'});assert.deepEqual(signedOut,[]);
});
test('exact source identity merges search matches with the host library, preserving host edits and distinct catalogs', () => {
  const rows = unifiedSongResults([{ id: 'host-edited', title: 'Host Title', artist: 'Host Artist', rating: 'unrated', source: { provider: 'karafun', catalog: 'catalog', songId: '123' } }], new Set(['host-edited']), { karaFun: reply, karaFunConnected: true, sort: 'import-oldest' });
  assert.equal(rows.length, 2); assert.equal(rows[0].id, 'host-edited'); assert.equal(rows[0].title, 'Host Title'); assert.equal(rows[0].persisted, true);
  assert.equal(rows[0].karaFunReceipt, undefined); assert.equal(rows[1].persisted, false);
  assert.deepEqual(rows[1].karaFunReceipt, { searchId: 'receipt', catalog: 'community', songId: '123' });
});
test('duet selection preserves exact source, saved host overrides and local markers', () => {
  const songs = { ...reply, songs: [{ ...reply.songs[0], isDuet: true }, reply.songs[1]] };
  const saved = { id: 'stored', title: 'Saved title', artist: 'Provider Artist', rating: 'clean' as const,
    source: { provider: 'karafun' as const, catalog: 'catalog' as const, songId: '123' } };
  const local = { id: 'imported', title: 'Local duet', artist: 'Local Artist', rating: 'clean' as const, isDuet: true };
  const options = { karaFun: songs, karaFunConnected: true, sort: 'import-oldest' as const, matches: (row: { isDuet?: boolean }) => row.isDuet === true };
  assert.deepEqual(unifiedSongResults([local], new Set([local.id]), options).map(row => row.id), ['imported', 'karafun-search:catalog:123']);
  assert.deepEqual(unifiedSongResults([saved, local], new Set([saved.id, local.id]), options).map(row => row.id), ['stored', 'imported']);
  assert.deepEqual(unifiedSongResults([{ ...saved, isDuet: false }, local], new Set([saved.id, local.id]), options).map(row => row.id), ['imported']);
});

test('disconnected KaraFun hides saved and live matches', () => {
  const saved = unifiedSongResults([{ id: 'saved', title: 'Host Title', artist: 'A', rating: 'clean', source: { provider: 'karafun', catalog: 'catalog', songId: '123' } }], new Set(['saved']), { karaFunConnected: false, sort: 'import-oldest' });
  assert.equal(saved.filter(row => row.resultProvider === 'karafun').length, 0);
  assert.equal(unifiedSongResults([], new Set(), { karaFun: reply, karaFunConnected: false, sort: 'import-oldest' }).length, 0);
});

function youtube(songs: Pick<YouTubeKaraokeSong, 'videoId' | 'artist' | 'title'>[], metadataSource: YouTubeKaraokeSong['metadataSource'] = 'youtube-metadata'): YouTubeSearchResult {
  return { provider: 'youtube', status: 'ok', searchId: 'yt-receipt', counts: emptyYouTubeSearchCounts(), message: '', qualityNote: '',
    songs: songs.map(song => ({ ...song, provider: 'youtube', durationSeconds: 200, metadataSource, videoTitle: song.title, watchUrl: `https://www.youtube.com/watch?v=${song.videoId}`,
      channelId: 'UC1234567890123456789012', channelHandle: null, channelName: 'Karaoke', channelUrl: '', channelApproval: 'karaoke-hint' })) };
}
test('YouTube discovery falls back by song across local, community and other catalogs, without merging recordings', () => {
  const rows = unifiedSongResults([
    { id: 'local', title: 'Wonderwall', artist: 'Oasis', rating: 'clean' },
    { id: 'kn', title: 'Don’t Look Back In Anger', artist: 'Oasis', rating: 'unrated', source: { provider: 'youtube', videoId: 'NerdsTrack1', brandSlug: 'Creator' } },
  ], new Set(['local']), { karaFunConnected: false, sort: 'import-oldest',
    youtube: youtube([{ videoId: 'Discovery01', title: '  WONDERWALL ', artist: 'oasis' }, { videoId: 'Discovery02', title: "Don't Look Back in Anger", artist: 'Oasis' },
      { videoId: 'Discovery03', title: 'Champagne Supernova', artist: 'Oasis' }, { videoId: 'Discovery04', title: 'Wonderwall', artist: 'Ryan Adams' },
      { videoId: 'Discovery05', title: 'Wonderwall', artist: null }, { videoId: 'Discovery06', title: 'Wonderwall (Live)', artist: 'Oasis' },
      { videoId: 'Discovery07', title: 'Some Might Say', artist: 'Oasis' }]),
  });
  assert.deepEqual(rows.map(row => row.id), ['local', 'kn', 'youtube-search:Discovery03', 'youtube-search:Discovery04', 'youtube-search:Discovery06', 'youtube-search:Discovery07']);
  assert.equal(rows[0].rating, 'clean');
});
test('video-title guesses can be reversed; verified artist/track metadata cannot', () => {
  const local = [{ id: 'local', title: 'Wonderwall', artist: 'Oasis', rating: 'clean' as const }];
  const songs = [{ videoId: 'Discovery01', title: 'Oasis', artist: 'Wonderwall' }];
  assert.equal(unifiedSongResults(local, new Set(), { karaFunConnected: false, sort: 'import-oldest', youtube: youtube(songs, 'video-title') }).length, 1);
  assert.equal(unifiedSongResults(local, new Set(), { karaFunConnected: false, sort: 'import-oldest', youtube: youtube(songs) }).length, 2);
});
test('saved YouTube recordings remain selectable; discovery is last even when sorting', () => {
  const local = [{ id: 'saved-yt', title: 'Wonderwall', artist: 'Oasis', rating: 'clean' as const, source: { provider: 'youtube' as const, videoId: 'SavedVideo1' } },
    { id: 'file', title: 'Z Local', artist: 'Z Artist', rating: 'clean' as const }];
  const search = youtube([{ videoId: 'Discovery01', title: 'Wonderwall', artist: 'Oasis' }, { videoId: 'Discovery02', title: 'A Fallback', artist: 'A Artist' }]);
  for (const sort of ['import-oldest', 'title-asc', 'title-desc', 'artist-asc', 'artist-desc'] as const) {
    const rows = unifiedSongResults(local, new Set(['saved-yt', 'file']), { karaFunConnected: false, sort, youtube: search });
    assert.equal(rows.length, 3); assert.equal(rows.at(-1)?.title, 'A Fallback'); assert.ok(rows.some(row => row.id === 'saved-yt' && row.persisted));
  }
});
test('provider colors retain explicit identities and distinguish imported files from online recordings', () => {
  const rows = unifiedSongResults([{ id: 'file', title: 'A', artist: 'B', rating: 'clean' }, { id: 'yt', title: 'Y', artist: 'Z', rating: 'unrated', source: { provider: 'youtube', videoId: 'Abcdefghijk' } }, { id: 'kn', title: 'K', artist: 'N', rating: 'unrated', source: { provider: 'youtube', videoId: 'Abcdefghijl', brandSlug: 'TheProperVolume' } }], new Set(['file', 'yt', 'kn']), { karaFunConnected: false, sort: 'import-oldest' });
  assert.deepEqual(rows.map(row => RESULT_PROVIDER_COLORS[row.resultProvider]), ['#601CE9', '#fb7f3f', '#ff0033']);
  assert.equal(RESULT_PROVIDER_COLORS.dropbox, '#0061fe');
  assert.equal(RESULT_PROVIDER_COLORS['google-drive'], '#0EBC5F');
  assert.equal(RESULT_PROVIDER_COLORS.ftp, '#000000');
  assert.deepEqual(RESULT_PROVIDER_INK, {
    local: '#FFFFF3', dropbox: '#FFFFF3', 'google-drive': '#FFFFF3', ftp: '#00FF41', youtube: '#FFFFF3', karaokenerds: '#000000',
    karafun: '#FFFFF3', partytyme: '#000000', singa: '#000000', sunfly: '#000000', stingray: '#000000',
  });
  assert.equal(RESULT_PROVIDER_COLORS.karafun, '#d5167a');
  assert.equal(RESULT_PROVIDER_COLORS.partytyme, '#FACC15');
});
test('cached generic YouTube rows also defer to other sources without deleting saved recordings', () => {
  const library = [{ id: 'cached', artist: 'Oasis', title: 'Wonderwall', rating: 'clean' as const, source: { provider: 'youtube' as const, videoId: 'SavedVideo1' } },
    { id: 'file', artist: 'Oasis', title: 'Wonderwall', rating: 'clean' as const }];
  const rows = unifiedSongResults(library, new Set(['cached', 'file']), { karaFunConnected: false, sort: 'import-oldest' });
  assert.deepEqual(rows.map(row => row.id), ['file']); assert.equal(library.length, 2); assert.equal(library[0].id, 'cached');
});

test('source filter limits the view before fallback matching and keeps exact provider metadata', () => {
  const local = [{ id: 'local', artist: 'Oasis', title: 'Wonderwall', rating: 'clean' as const }];
  const videos = youtube([{ videoId: 'Discovery01', title: 'Wonderwall', artist: 'Oasis' }]);
  Object.assign(videos.songs[0], { channelName: 'A karaoke channel', durationSeconds: 240, dateAdded: '2024-03-01' });
  const input = { karaFunConnected: false, sort: 'import-oldest' as const, youtube: videos };
  assert.deepEqual(unifiedSongResults(local, new Set(['local']), input).map(row => row.id), ['local']);
  const rows = unifiedSongResults(local, new Set(['local']), { ...input, sourceFilters: ['youtube'] });
  assert.deepEqual(rows.map(row => [row.resultProvider, row.channelName, row.durationSeconds, row.dateAdded]), [['youtube', 'A karaoke channel', 240, '2024-03-01']]);
  assert.deepEqual(unifiedSongResults(local, new Set(['local']), { ...input, sourceFilters: ['youtube'], sourceVisibility: { youtube: false } }), []);
  assert.deepEqual(unifiedSongResults(local, new Set(['local']), { ...input, sourceFilters: ['local', 'youtube'] }).map(row => row.id), ['local']);
});

const conceited = { artist: 'Lola Young', title: 'Conceited', rating: 'clean' as const };
const olderConceited = { ...conceited, id: 'older', djCode: 'PVOL', trackNumber: '0086' };
const newerConceited = { ...conceited, id: 'newer', djCode: 'PVOL-0303' };
const revisionSearch = { karaFunConnected: false, sort: 'import-oldest' as const };

test('the newer verified TPV revision wins independently of display order and import timestamps', () => {
  const older = { ...olderConceited, dateAdded: '2026-11-01' };
  const newer = { ...newerConceited, dateAdded: '2026-01-01' };
  const saved = new Set([older.id, newer.id]);
  for (const rows of [[older, newer], [newer, older]]) {
    const results = unifiedSongResults(rows, saved, revisionSearch);
    assert.deepEqual(results.map(row => row.id), [newer.id]);
    assert.deepEqual(rows.map(row => row.dateAdded).sort(), ['2026-01-01', '2026-11-01']);
  }
});

test('revisions fall back to exact imported MP4 basenames and preserve unknown matches and alternate arrangements', () => {
  const older = { ...conceited, id: 'older' }, newer = { ...conceited, id: 'newer' };
  const unrelatedPVOL = { ...conceited, id: 'unverified', djCode: 'PVOL-1111' };
  const differentBrand = { ...conceited, id: 'other-brand', djCode: 'CK-0303' };
  const altInstrumental = { ...newerConceited, id: 'instrumental' };
  const altKey = { ...olderConceited, id: 'new-key', metadataFields: [{ name: 'Key', value: 'C major' }] };
  const altVocals = { ...olderConceited, id: 'backing', metadataFields: [{ name: 'Vocal Mix', value: 'Backing vocals' }] };
  const altDuet = { ...olderConceited, id: 'duet', isDuet: true };
  const differentTitle = { ...olderConceited, id: 'tagged-title', title: 'Conceited (Lower Key)' };
  const otherArtist = { ...olderConceited, id: 'cover', artist: 'Another Artist' };
  const library = [older, newer, unrelatedPVOL, differentBrand, altInstrumental, altKey, altVocals, altDuet, differentTitle, otherArtist];
  const filenames = {
    older: 'PVOL-0086 - Lola Young - Conceited.mp4',
    newer: 'pvol-0303 - lola young - conceited.MP4',
    instrumental: 'PVOL-0303 - Lola Young - Conceited (Instrumental).mp4',
  };

  assert.deepEqual(unifiedSongResults(library, new Set(library.map(row => row.id)), { ...revisionSearch, filenames })
    .map(row => row.id), ['newer', 'unverified', 'other-brand', 'instrumental', 'new-key', 'backing', 'duet', 'tagged-title', 'cover']);
});

test('the older result remains when the newer revision is absent, missing, filtered out or has conflicting identity', () => {
  const library = [olderConceited, newerConceited], saved = new Set(library.map(row => row.id));
  assert.deepEqual(unifiedSongResults([olderConceited], saved, revisionSearch).map(row => row.id), ['older']);
  assert.deepEqual(unifiedSongResults(library, saved, { ...revisionSearch, missingMedia: new Set(['newer']) }).map(row => row.id), ['older', 'newer']);
  assert.deepEqual(unifiedSongResults(library, saved, { ...revisionSearch, matches: row => row.id !== 'newer' }).map(row => row.id), ['older']);
  assert.deepEqual(unifiedSongResults(library, saved, { ...revisionSearch, filenames: {
    newer: 'PVOL-8888 - Lola Young - Conceited.mp4',
  } }).map(row => row.id), ['older', 'newer']);
});


test('Karaoke Nerds durations survive the exact recording join and unified rendering', () => {
  const saved = { id: 'saved', title: 'Other title', artist: 'Same artist', rating: 'clean' as const,
    discoveryOrigin: 'karaokenerds' as const, source: { provider: 'youtube' as const, videoId: 'abcdefghijk' } };
  const state = { ...createInitialState('show', 'host'), versions: [saved] };
  const tracks: LibraryCatalogTrack[] = [
    { title: 'Song', artist: 'Same artist', youtubeId: 'abcdefghijk', durationSeconds: 245.5 },
    { title: 'Song', artist: 'Same artist', youtubeId: 'ABCDEFGHIJK', durationSeconds: 191 },
    { title: 'Song', artist: 'Same artist', youtubeId: '01234567890', durationSeconds: Infinity },
  ];
  const library = unifiedLibrary(state, 'Song', {}, 'import-oldest', 'all', tracks);
  const rows = unifiedSongResults(library, new Set([saved.id]), { karaFunConnected: false, sort: 'import-oldest' });
  assert.deepEqual(rows.map(row => [row.id, row.durationSeconds]), [
    ['saved', 245.5], ['catalog:youtube:ABCDEFGHIJK', 191], ['catalog:youtube:01234567890', undefined],
  ]);
});

test('Karaoke Nerds revisions participate only with a verified complete producer catalog number', () => {
  const state = { ...createInitialState('show', 'epoch'), versions: [olderConceited] };
  const saved = new Set(state.versions.map(row => row.id));
  const brand = { artist: 'Lola Young', title: 'Conceited', brandSlug: 'TheProperVolume', brandCode: 'PVOL' };
  const older = { ...brand, youtubeId: 'olderKN0001', catalogNumber: 'PVOL-0086' };
  const newer = { ...brand, youtubeId: 'newerKN0001', catalogNumber: 'PVOL-0303' };
  const unknown = { ...brand, youtubeId: 'otherKN0001' };
  const conflicting = { ...brand, youtubeId: 'otherKN0002', brandSlug: 'CapitalKaraoke', brandCode: 'CK', catalogNumber: 'PVOL-0303' };
  const search = (remote: LibraryCatalogTrack[]) => unifiedSongResults(
    unifiedLibrary(state, 'Conceited', {}, 'import-oldest', 'all', remote), saved, revisionSearch,
  ).map(row => row.id);

  assert.deepEqual(search([older, newer, unknown, conflicting]), [
    'catalog:youtube:newerKN0001', 'catalog:youtube:otherKN0001', 'catalog:youtube:otherKN0002',
  ]);
  assert.deepEqual(search([unknown, conflicting]), [
    'older', 'catalog:youtube:otherKN0001', 'catalog:youtube:otherKN0002',
  ]);
});

test('sorting by date looks up only local files without a saved date', () => {
  const song = { title: 'Song', artist: 'Artist', rating: 'clean' as const };
  const library = [{ ...song, id: 'imported', localAddedDate: '2026-12-01' }, { ...song, id: 'legacy' },
    { ...song, id: 'named', metadataFields: [{ name: 'Date Added', value: '2025-06-01' }] }, { ...song, id: 'unlinked' }];
  const rows = unifiedSongResults(library, new Set(library.map(item => item.id)), { karaFunConnected: false, sort: 'import-oldest' });
  assert.equal(rows.length, 4);
  assert.deepEqual(undatedLocalResultIds(rows, { imported: 'a.mp4', legacy: 'b.mp4', named: 'c.mp4' }), ['legacy']);
});
