import { strict as assert } from 'node:assert';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { LocalCommunityBrowser } from '../../src/main/karaokenerds-local-browser';

const item = (id: number, title = 'Popular') => ({ Id: id, Artist: 'Nada Surf', Title: title, Brand: 'internal-42', Watch: 'https://www.youtube.com/watch?v=abcdefghijk', Created: null });

test('searches the existing local snapshot without creating a database or contacting the provider', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tpv-local-catalog-'));
  const path = join(dir, 'catalog.sqlite');
  const browser = new LocalCommunityBrowser(path);
  assert.equal(browser.search('nada').status, 'missing');
  const db = new DatabaseSync(path);
  try {
    db.exec('CREATE TABLE community_catalog (id INTEGER PRIMARY KEY, snapshot TEXT, last_success INTEGER); CREATE TABLE community_brand_mappings (upstream_brand TEXT, display_name TEXT)');
    db.prepare('INSERT INTO community_catalog VALUES (1, ?, ?)').run(JSON.stringify({ Items: [{ ...item(1), Created: '/Date(1738540800000)/' }, { ...item(2, 'Alternate'), Brand: 'unknown', Watch: 'https://example.com/not-a-video' }] }), 123);
    db.prepare('INSERT INTO community_brand_mappings VALUES (?, ?)').run('internal-42', 'The Proper Volume');
    const result = browser.search('NADA popular');
    assert.equal(result.status, 'ready');
    if (result.status !== 'ready') throw new Error('Unexpected status');
    assert.deepEqual(result.tracks, [{ id: 1, artist: 'Nada Surf', title: 'Popular', brand: 'The Proper Volume', brandName: 'The Proper Volume', brandCode: 'internal-42', dateAdded: '2025-02-03', youtubeId: 'abcdefghijk' }]);
    assert.deepEqual(browser.search('Artist', undefined, { artist: 'Nada Surf' }).tracks.map(track => track.id), [1, 2]);
    assert.deepEqual(browser.search('Nada Surf', undefined, { artist: 'Nada' }).tracks, []);
    assert.deepEqual(browser.search('The Proper Volume', undefined, { brand: 'PVOL' }).tracks.map(track => track.id), [1]);
    const unknown = browser.search('alternate');
    assert.equal(unknown.status, 'ready');
    if (unknown.status !== 'ready') throw new Error('Unexpected status');
    assert.equal(unknown.tracks[0].brand, null);
    assert.equal(unknown.tracks[0].youtubeId, null);
    db.prepare('UPDATE community_catalog SET snapshot = ? WHERE id = 1').run(JSON.stringify({ Items: [item(3, 'New Song')] }));
    const updated = browser.search('new song');
    assert.equal(updated.status, 'ready');
    if (updated.status !== 'ready') throw new Error('Unexpected status');
    assert.equal(updated.tracks[0].id, 3);
    db.exec('ALTER TABLE community_brand_mappings ADD COLUMN slug TEXT');
    db.prepare('UPDATE community_brand_mappings SET slug = ?').run('TheProperVolume');
    browser.close();
    const mapped = browser.search('new song');
    assert.equal(mapped.status, 'ready');
    if (mapped.status === 'ready') assert.equal(mapped.tracks[0].brandSlug, 'TheProperVolume');
    assert.throws(() => browser.search('x'), /at least two characters/);
  } finally { db.close(); browser.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('limits results and reports unusable databases without exposing paths', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tpv-local-catalog-'));
  const path = join(dir, 'catalog.sqlite');
  const db = new DatabaseSync(path);
  const browser = new LocalCommunityBrowser(path);
  try {
    db.exec('CREATE TABLE community_catalog (id INTEGER PRIMARY KEY, snapshot TEXT, last_success INTEGER)');
    const rows = Array.from({ length: 51 }, (_, i) => ({ ...item(i), Watch: 'https://www.youtube.com/watch?v=video' + String(i).padStart(6, '0') }));
    // The duplicate surrounds the boundary. It must not consume an offset.
    rows.splice(50, 0, { ...rows[49], Id: 51 });
    db.prepare('INSERT INTO community_catalog VALUES (1, ?, NULL)').run(JSON.stringify({ Items: rows }));
    const result = browser.search('nada');
    assert.equal(result.status, 'ready');
    if (result.status !== 'ready') throw new Error('Unexpected status');
    assert.equal(result.tracks.length, 50);
    assert.equal(result.limited, true);
    assert.ok(result.nextCursor);
    const next = browser.search('Nada', result.nextCursor);
    assert.equal(next.status, 'ready');
    assert.deepEqual(next.tracks.map(track => track.id), [50]);
    assert.equal(next.nextCursor, null);
    assert.equal(browser.search('different song', result.nextCursor).status, 'invalid-request');
    db.prepare('UPDATE community_catalog SET snapshot = ? WHERE id = 1').run(JSON.stringify({ Items: Array.from({ length: 51 }, (_, i) => item(i, 'Updated song')) }));
    assert.equal(browser.search('nada', result.nextCursor).status, 'invalid-request');
    db.prepare('UPDATE community_catalog SET snapshot = ? WHERE id = 1').run('{not json');
    assert.equal(browser.search('nada').status, 'unavailable');
  } finally { browser.close(); db.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('pages dated recent videos newest first and fences cursors to the active window', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tpv-local-latest-catalog-'));
  const path = join(dir, 'catalog.sqlite');
  const db = new DatabaseSync(path);
  const browser = new LocalCommunityBrowser(path);
  const now = Date.parse('2026-12-03T12:00:00Z');
  try {
    db.exec('CREATE TABLE community_catalog (id INTEGER PRIMARY KEY, snapshot TEXT, last_success INTEGER)');
    const rows = Array.from({ length: 54 }, (_, i) => ({
      ...item(i), Watch: 'https://www.youtube.com/watch?v=video' + String(i).padStart(6, '0'),
      Created: '/Date(' + Date.parse(i === 0 ? '2026-10-02' : i === 53 ? '2026-12-04' : i % 2 ? '2026-11-27' : '2026-12-03') + ')/',
    }));
    db.prepare('INSERT INTO community_catalog VALUES (1, ?, NULL)').run(JSON.stringify({ Items: rows }));
    const first = browser.latest(30, undefined, now);
    assert.equal(first.status, 'ready');
    assert.equal(first.tracks.length, 50);
    assert.equal(first.tracks[0].dateAdded, '2026-12-03');
    assert.ok(first.nextCursor);
    const rest = browser.latest(30, first.nextCursor, now);
    assert.equal(rest.status, 'ready');
    assert.equal(rest.tracks.length, 2);
    assert.equal(rest.nextCursor, null);
    assert.equal(browser.latest(29, first.nextCursor, now).status, 'invalid-request');
  } finally { browser.close(); db.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('reads a verified producer overlay from the offline catalog and withholds ambiguous or wrong-brand IDs', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tpv-local-catalog-'));
  const path = join(dir, 'catalog.sqlite');
  const db = new DatabaseSync(path);
  const browser = new LocalCommunityBrowser(path);
  try {
    db.exec(`CREATE TABLE community_catalog (id INTEGER PRIMARY KEY, snapshot TEXT, last_success INTEGER);
      CREATE TABLE community_brand_mappings (upstream_brand TEXT, display_name TEXT, slug TEXT);
      CREATE TABLE community_video_metadata (youtube_id TEXT PRIMARY KEY, brand_slug TEXT, producer_track_code TEXT, code_source TEXT)`);
    const rows = [1, 2, 3].map(id => ({ ...item(id), Brand: 'PVOL', Watch: 'https://www.youtube.com/watch?v=abcdefghij' + id }));
    db.prepare('INSERT INTO community_catalog VALUES (1, ?, NULL)').run(JSON.stringify({ Items: [...rows, { ...rows[2], Id: 4 }] }));
    db.prepare('INSERT INTO community_brand_mappings VALUES (?, ?, ?)').run('PVOL', 'The Proper Volume', 'TheProperVolume');
    const insert = db.prepare('INSERT INTO community_video_metadata VALUES (?, ?, ?, ?)');
    insert.run('abcdefghij1', 'TheProperVolume', 'PVOL-0042', 'creator-catalog');
    insert.run('abcdefghij2', 'AnotherBrand', 'PVOL-0042', 'creator-catalog');
    insert.run('abcdefghij3', 'TheProperVolume', 'PVOL-0042', 'host-confirmed');
    assert.deepEqual(browser.search('popular').tracks.map(track => [track.id, track.catalogNumber]), [
      [1, 'PVOL-0042'], [2, undefined], [3, undefined],
    ]);
    db.prepare('UPDATE community_video_metadata SET code_source = ? WHERE youtube_id = ?').run('unverified', 'abcdefghij1');
    assert.equal(browser.search('popular').tracks[0]?.catalogNumber, undefined);
  } finally { browser.close(); db.close(); rmSync(dir, { recursive: true, force: true }); }
});
