/** Private operator process. Never register an HTTP route or serve these files. */
import { lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { createPool } from 'mysql2/promise';
import { isSongbookPublicId, type PublicSingerProfile } from '../src/domain/singer-songbook';
import { MySqlPublicProfileSafety } from '../src/relay/public-profile-safety';

function privatePassword(path: string | undefined): string {
  if (!path || !isAbsolute(path)) throw new Error('Invalid reviewer password file.');
  const info = lstatSync(path);
  if (!info.isFile() || info.isSymbolicLink() || info.size < 1 || info.size > 1024 || (info.mode & 0o077) !== 0)
    throw new Error('Reviewer password file must be private.');
  const password = readFileSync(path, 'utf8').replace(/\r?\n$/, '');
  if (!password) throw new Error('Reviewer password file is empty.');
  return password;
}
function accountId(value: string | undefined): number {
  if (!value || !/^[1-9]\d{0,9}$/.test(value) || Number(value) > 0xffffffff) throw new Error('Invalid reviewer account reference.');
  return Number(value);
}
function receipt(value: string | undefined): string {
  if (!isSongbookPublicId(value)) throw new Error('Invalid report receipt.');
  return value;
}
const esc = (value: string) => value.replace(/[&<>"']/g, symbol => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[symbol]!);
function reviewHtml(path: string | undefined, profile: PublicSingerProfile, heading: string, digest: string): void {
  if (!path || !isAbsolute(path) || !/\.html$/i.test(path)) throw new Error('Choose a new private absolute HTML file for review.');
  const tracks = (rows: { title: string; artist: string }[]) => '<ul>' + rows.map(track => '<li>' + esc(track.title) + ' · ' + esc(track.artist) + '</li>').join('') + '</ul>';
  const html = '<!doctype html><html lang="en"><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\';"><title>Private public profile review</title><style>body{font:16px system-ui;max-width:900px;margin:32px auto;padding:0 20px;line-height:1.5}img{max-width:320px;max-height:320px;object-fit:contain}code{overflow-wrap:anywhere}p{white-space:pre-wrap;overflow-wrap:anywhere}</style><h1>' +
    esc(heading) + '</h1><p>Exact review checksum: <code>' + esc(digest) + '</code></p><h2>' + esc(profile.name) + '</h2><p>' +
    esc(profile.bio) + '</p>' + (profile.username ? '<p>Public username: @' + esc(profile.username) + '</p>' : '') +
    (profile.avatar ? '<img alt="Public profile photo" src="' + esc(profile.avatar) + '">' : '') +
    '<h2>Favorite Artists</h2><ul>' + profile.favoriteArtists.map(name => '<li>' + esc(name) + '</li>').join('') + '</ul><h2>Playlists</h2>' +
    profile.playlists.map(list => '<h3>' + esc(list.name) + '</h3>' + tracks(list.tracks)).join('') +
    '<h2>Performance History</h2>' + tracks(profile.history) + '</html>';
  writeFileSync(path, html, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
}

async function run(): Promise<void> {
  const [command, first, second, ...extra] = process.argv.slice(2);
  if (extra.length || !command) throw new Error('Usage: queue [after-account], show ACCOUNT ABSOLUTE_HTML, approve ACCOUNT CHECKSUM, suspend ACCOUNT, resume ACCOUNT, reports [after-receipt], report RECEIPT ABSOLUTE_HTML, resolve RECEIPT, prune-resolved');
  const socketPath = process.env.TPV_MYSQL_SOCKET;
  if (!socketPath || !isAbsolute(socketPath)) throw new Error('Set TPV_MYSQL_SOCKET to the private MySQL socket.');
  const pool = createPool({ socketPath, database: 'tpv_booth_accounts', user: 'tpv_public_profile_reviewer',
    password: privatePassword(process.env.TPV_PUBLIC_PROFILE_REVIEW_PASSWORD_FILE), charset: 'utf8mb4', multipleStatements: false, connectionLimit: 1, connectTimeout: 5000 });
  try {
    const safety = new MySqlPublicProfileSafety(pool);
    if (!await safety.check()) throw new Error('Public profile safety schema is unavailable.');
    if (command === 'queue' && second === undefined) console.log(JSON.stringify(await safety.reviewQueue(first === undefined ? 0 : accountId(first)), null, 2));
    else if (command === 'show' && second !== undefined) {
      const found = await safety.reviewCandidate(accountId(first));
      if (!found?.digest) throw new Error('Profile is unavailable.');
      reviewHtml(second, found.profile, 'Candidate ' + found.accountId + ' · ' + found.state, found.digest);
      console.log(JSON.stringify({ accountId: found.accountId, state: found.state, digest: found.digest }));
    } else if (command === 'approve' && second && /^[a-f0-9]{64}$/.test(second)) {
      await safety.reviewDecision(accountId(first), command, second); console.log('Approved exact current projection.');
    } else if ((command === 'suspend' || command === 'resume') && second === undefined) {
      await safety.reviewDecision(accountId(first), command); console.log(command === 'suspend' ? 'Profile suspended.' : 'Suspension removed; new review is required.');
    } else if (command === 'reports' && second === undefined) console.log(JSON.stringify(await safety.reports(first === undefined ? '' : receipt(first)), null, 2));
    else if (command === 'report' && second !== undefined) {
      const found = await safety.reportEvidence(receipt(first));
      if (!found) throw new Error('Report is unavailable.');
      reviewHtml(second, found.profile, 'Report ' + found.receipt + ' · ' + found.reason + ': ' + found.details, found.contentHash);
      console.log(JSON.stringify({ accountId: found.accountId, receipt: found.receipt, contentHash: found.contentHash }));
    } else if (command === 'resolve' && second === undefined) { await safety.resolveReport(receipt(first), Date.now()); console.log('Report resolved.'); }
    else if (command === 'prune-resolved' && first === undefined)
      console.log(JSON.stringify({ deleted: await safety.pruneResolvedReports(Date.now()) }));
    else throw new Error('Invalid reviewer command.');
  } finally { await pool.end(); }
}
void run().catch(error => { console.error(error instanceof Error ? error.message : 'Review failed.'); process.exitCode = 1; });
