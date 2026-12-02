import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { DIVEBAR_IDENTITY_NAMESPACE, divebarPathIdentity, parseDivebarCsv } from './divebar-csv';

const header = 'brand,dj_code,artist,track_name,date_modified,source_path,review';
const csv = (rows: string) => Buffer.from(header + '\n' + rows);
const row = (path: string) => `Example Brand,42,Demo Artist,Demo Track,2024-02-29,${path},`;

test('parses and preserves quoted text, CRLF, and a pinned raw-byte digest', () => {
  const bytes = Buffer.from(header + '\r\n' +
    '"Example, Videos",42,"Demo ""Artist""","Demo\r\nTrack",2024-02-29,"Videos/Title, Mix.mp4","Fixture note"\r\n');
  const { sha256, rows } = parseDivebarCsv(bytes);
  assert.equal(sha256, createHash('sha256').update(bytes).digest('hex'));
  assert.deepEqual(rows, [{
    sourcePath: 'Videos/Title, Mix.mp4',
    identity: createHash('sha256').update(DIVEBAR_IDENTITY_NAMESPACE + '\0videos/title, mix.mp4').digest('hex'),
    brand: 'Example, Videos', djCode: '42', artist: 'Demo "Artist"', trackName: 'Demo\r\nTrack',
    dateModified: '2024-02-29', review: 'Fixture note',
  }]);
});

test('keeps unresolved fields and separate recordings that have the same metadata', () => {
  const result = parseDivebarCsv(csv([
    'Example Brand,,,,,Inventory/Unsorted.mp4,Check credits',
    row('Inventory/Take One.mp4'),
    row('Inventory/Take Two.mp4'),
  ].join('\n')));
  assert.deepEqual(result.rows[0], {
    sourcePath: 'Inventory/Unsorted.mp4', identity: divebarPathIdentity('Inventory/Unsorted.mp4'), brand: 'Example Brand',
    djCode: null, artist: null, trackName: null, dateModified: null, review: 'Check credits',
  });
  assert.notEqual(result.rows[1].identity, result.rows[2].identity);
});

test('folds slash direction, case and canonical Unicode while preserving accents', () => {
  assert.equal(divebarPathIdentity('Inventory/CAFÉ.MP4'), divebarPathIdentity('inventory\\cafe\u0301.mp4'));
  assert.notEqual(divebarPathIdentity('Inventory/Café.mp4'), divebarPathIdentity('Inventory/Cafe.mp4'));
  assert.throws(() => parseDivebarCsv(csv([row('Inventory/CAFÉ.MP4'), row('inventory\\cafe\u0301.mp4')].join('\n'))), {
    message: 'DiveBar CSV row 3 duplicates the source_path identity from row 2.',
  });
});

test('rejects unsafe source identities without revealing their value', () => {
  for (const path of ['', '/Example/Track.mp4', 'C:Example.mp4', 'C:/Example/Track.mp4', '../Example.mp4',
    'Example/../Track.mp4', 'Example/./Track.mp4', 'Example//Track.mp4', 'Example/Track.mp4.',
    'Example/NUL.mp4', 'Example/Track.mp4:alternate', 'Example/Track\u0000.mp4', 'Example/Track\u202e.mp4']) {
    assert.throws(() => parseDivebarCsv(csv(row(path))), { message: 'DiveBar CSV row 2 has an invalid relative source_path.' });
  }
});

test('rejects invalid encoding, header, record shape, quote placement and dates', () => {
  assert.throws(() => parseDivebarCsv(Buffer.concat([csv(''), Buffer.from([0xc0, 0xaf])])), /not valid UTF-8/);
  assert.throws(() => parseDivebarCsv(Buffer.from('brand,path\nDemo,Demo.mp4')), /expected header/);
  assert.throws(() => parseDivebarCsv(csv('')), /has no catalog rows/);
  assert.throws(() => parseDivebarCsv(csv('Example Brand,42')), /row 2 does not have the expected fields/);
  assert.throws(() => parseDivebarCsv(csv(row('Example/Track.mp4') + ',extra')), /row 2 has too many fields/);
  assert.throws(() => parseDivebarCsv(csv(row('"Example/Track.mp4') )), /row 2 has an unterminated quoted field/);
  assert.throws(() => parseDivebarCsv(csv(row('"Example/Track.mp4"trailer'))), /row 2 has invalid CSV quoting/);
  assert.throws(() => parseDivebarCsv(csv(row('Example/Track.mp4').replace('2024-02-29', '2025-02-29'))), /row 2 has an invalid date_modified/);
  assert.throws(() => parseDivebarCsv(csv(row('Example/Track.mp4').replace('Example Brand', ''))), /row 2 has a missing brand/);
});
