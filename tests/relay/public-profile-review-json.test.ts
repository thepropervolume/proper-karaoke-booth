import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chmod, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { publicProfileDigest, PublicProfileSafetyError } from '../../src/relay/public-profile-safety';
import { encodeReviewerResponse, handleReviewerRequest, parseReviewerRequest, REVIEW_REQUEST_BYTES, REVIEW_RESPONSE_BYTES,
  reviewError, type ReviewerAuthority, type ReviewerRequest, type ReviewerResponse } from '../../src/relay/public-profile-review-json';
import { privateReviewerPassword } from '../../src/relay/public-profile-reviewer-config';
import type { PublicSingerProfile } from '../../src/domain/singer-songbook';

const receipt = 'a'.repeat(43);
const profile: PublicSingerProfile = { slug: 'b'.repeat(43), name: 'Sample Singer', bio: '', favoriteArtists: [], playlists: [],
  history: [{ title: 'Signal Check', artist: 'Sample Artist' }], username: 'sample-singer' };
const digest = publicProfileDigest(profile);
const parsed = (operation: string, params: Record<string, unknown> = {}): ReviewerRequest => {
  const request = parseReviewerRequest(Buffer.from(JSON.stringify({ version: 1, operation, params })));
  assert.ok(request);
  return request;
};
const report = { receipt, accountId: 42, contentHash: digest, reason: 'spam', details: 'Fixture report', createdAt: 1234, resolvedAt: null as number | null, profile };

function rehearsal() {
  const calls: string[] = [];
  let evidence: typeof report | null = { ...report };
  const authority = {
    async reviewQueue(after: number) { calls.push('queue:' + after); return { next: 45, candidates: [
      { accountId: 42, digest, name: profile.name, email: 'must-not-be-output' },
    ] }; },
    async reviewCandidate(id: number) { calls.push('show:' + id); return { accountId: id, state: 'pending', consent: true, suspended: false, digest, profile,
      password: 'must-not-be-output', accountEmail: 'must-not-be-output' }; },
    async reports(after: string) { calls.push('reports:' + after); return [
      { ...report, slug: profile.slug, reporterId: 25, reporterEmail: 'must-not-be-output' },
    ]; },
    async reportEvidence(value: string) { calls.push('report:' + value); return evidence && { ...evidence, reporterId: 25, reporterEmail: 'must-not-be-output' }; },
    async reviewDecision(accountId: number, decision: string, hex?: string) { calls.push('decision:' + accountId + ':' + decision + ':' + (hex ?? '')); },
    async resolveReport(value: string, now: number) {
      calls.push('resolve:' + value + ':' + now);
      if (evidence) evidence = { ...evidence, resolvedAt: evidence.resolvedAt ?? now };
    },
  } as unknown as ReviewerAuthority;
  return { calls, authority, setEvidence: (value: typeof report | null) => { evidence = value; } };
}

test('only the exact versioned command shapes and uint32/receipt/digest formats are accepted', () => {
  for (const [operation, params] of [
    ['queue', {}], ['queue', { afterAccountId: 0xffffffff }], ['show', { accountId: 1 }],
    ['approve', { accountId: 42, digest }], ['suspend', { accountId: 42 }], ['resume', { accountId: 42 }],
    ['reports', {}], ['reports', { afterReceipt: receipt }], ['report', { receipt }], ['resolve', { receipt }],
  ] as [string, Record<string, unknown>][]) assert.equal(parsed(operation, params).operation, operation);
  for (const input of [
    '{"version":1,"operation":"queue","params":{},"actor":{"type":"member","id":"1"}}',
    '{"version":1,"operation":"queue","params":{},"requestId":"not-allowed"}',
    '{"version":1,"operation":"queue","params":{"after":1}}',
    '{"version":1,"operation":"queue","params":{"afterAccountId":0}}',
    '{"version":1,"operation":"queue","params":{"afterAccountId":4294967296}}',
    '{"version":1,"operation":"show","params":{"accountId":1.1}}',
    '{"version":1,"operation":"show","params":{"accountId":"1"}}',
    '{"version":2,"operation":"queue","params":{}}',
    '{"version":1,"operation":"prune-resolved","params":{}}',
    '{"version":1,"operation":"queue","operation":"reports","params":{}}',
    '{"version":1,"version":1,"operation":"queue","params":{}}',
    '{"version":1,"operation":"queue","params":{"afterAccountId":1,"\\u0061fterAccountId":2}}',
    '{"version":1,"operation":"show","params":{"accountId":1,"__proto__":{}}}',
    '{"version":1,"operation":"report","params":{"receipt":"wrong"}}',
    '{"version":1,"operation":"approve","params":{"accountId":1,"digest":"BAD"}}',
    '{"version":1,"operation":"queue","params":[]} true',
    '{"version":1,"operation":"queue","params":{}}{"version":1,"operation":"queue","params":{}}',
  ]) assert.equal(parseReviewerRequest(Buffer.from(input)), null, input);
  assert.equal(parseReviewerRequest(Buffer.alloc(REVIEW_REQUEST_BYTES + 1)), null);
  assert.equal(parseReviewerRequest(Buffer.from([0xff, 0xfe])), null);
  assert.deepEqual(parseReviewerRequest(Buffer.from(' {"version":1,"operation":"queue","params":{}} \n')), parsed('queue'));
});

test('queue candidate and reports return only whitelisted fields, with explicit continuation cursors', async () => {
  const r = rehearsal();
  const queue = await handleReviewerRequest(parsed('queue'), r.authority);
  assert.deepEqual(queue, { ok: true, result: { kind: 'queue', next: 45, candidates: [{ accountId: 42, digest, name: profile.name }] } });
  const show = await handleReviewerRequest(parsed('show', { accountId: 42 }), r.authority);
  assert.deepEqual(show, { ok: true, result: { kind: 'candidate', accountId: 42, state: 'pending', consent: true, suspended: false, digest, profile } });
  const reports = await handleReviewerRequest(parsed('reports'), r.authority);
  assert.deepEqual(reports, { ok: true, result: { kind: 'reports', next: null, reports: [
    { receipt, accountId: 42, slug: profile.slug, contentHash: digest, reason: 'spam', details: 'Fixture report', createdAt: 1234 },
  ] } });
  assert.doesNotMatch(JSON.stringify([queue, show, reports]), /must-not-be-output|reporterId|reporterEmail|password/);
  r.authority.reviewQueue = async () => ({ next: 50, candidates: [] });
  assert.deepEqual(await handleReviewerRequest(parsed('queue', { afterAccountId: 42 }), r.authority), { ok: true, result: { kind: 'queue', next: 50, candidates: [] } });
});

test('a full report page returns its last receipt and rejects an out-of-order result', async () => {
  const r = rehearsal();
  const rows = Array.from({ length: 50 }, (_, index) => ({ ...report, slug: profile.slug,
    receipt: String(index + 1).padStart(43, '0') }));
  r.authority.reports = async () => rows as unknown as Awaited<ReturnType<ReviewerAuthority['reports']>>;
  const page = await handleReviewerRequest(parsed('reports'), r.authority);
  assert.ok(page.ok && page.result.kind === 'reports');
  assert.equal(page.result.reports.length, 50);
  assert.equal(page.result.next, rows.at(-1)!.receipt);
  assert.deepEqual(await handleReviewerRequest(parsed('reports', { afterReceipt: rows[0].receipt }), r.authority), reviewError('UNAVAILABLE'));
});

test('report detail exposes the verified historical profile and nullable resolution metadata only', async () => {
  const r = rehearsal();
  const result = await handleReviewerRequest(parsed('report', { receipt }), r.authority);
  assert.deepEqual(result, { ok: true, result: { kind: 'report', ...report } });
  r.setEvidence({ ...report, profile: { ...profile, name: 'Changed current name' } });
  assert.deepEqual(await handleReviewerRequest(parsed('report', { receipt }), r.authority), reviewError('UNAVAILABLE'));
  r.setEvidence(null);
  assert.deepEqual(await handleReviewerRequest(parsed('report', { receipt }), r.authority), reviewError('NOT_FOUND'));
});

test('exact decisions dispatch once, map known conflict/not-found, and treat unknown commit failures as unconfirmed', async () => {
  const r = rehearsal();
  assert.deepEqual(await handleReviewerRequest(parsed('approve', { accountId: 42, digest }), r.authority),
    { ok: true, result: { kind: 'decision', accountId: 42, decision: 'approve', applied: true, reviewedDigest: digest } });
  assert.deepEqual(await handleReviewerRequest(parsed('suspend', { accountId: 42 }), r.authority),
    { ok: true, result: { kind: 'decision', accountId: 42, decision: 'suspend', applied: true } });
  assert.deepEqual(await handleReviewerRequest(parsed('resume', { accountId: 42 }), r.authority),
    { ok: true, result: { kind: 'decision', accountId: 42, decision: 'resume', applied: true } });
  assert.equal(r.calls.filter(call => call.startsWith('decision:')).length, 3);
  let failures = 0;
  r.authority.reviewDecision = async () => { failures++; throw new PublicProfileSafetyError(409, 'PROFILE_CHANGED_OR_UNAVAILABLE'); };
  assert.deepEqual(await handleReviewerRequest(parsed('approve', { accountId: 42, digest }), r.authority), reviewError('CONFLICT'));
  assert.equal(failures, 1);
  r.authority.reviewDecision = async () => { failures++; throw new PublicProfileSafetyError(404, 'PROFILE_NOT_FOUND'); };
  assert.deepEqual(await handleReviewerRequest(parsed('resume', { accountId: 42 }), r.authority), reviewError('NOT_FOUND'));
  r.authority.reviewDecision = async () => { failures++; throw new Error('SQL query with confidential content'); };
  assert.deepEqual(await handleReviewerRequest(parsed('suspend', { accountId: 42 }), r.authority), reviewError('UNCONFIRMED'));
  assert.equal(failures, 3);
  r.authority.reviewCandidate = async () => { throw new Error('SQL secret'); };
  assert.deepEqual(await handleReviewerRequest(parsed('show', { accountId: 42 }), r.authority), reviewError('UNAVAILABLE'));
});

test('resolution requires existing evidence and a confirmed persisted timestamp, retaining the first timestamp', async () => {
  const r = rehearsal();
  assert.deepEqual(await handleReviewerRequest(parsed('resolve', { receipt }), r.authority, () => 9876),
    { ok: true, result: { kind: 'resolution', receipt, resolvedAt: 9876 } });
  assert.deepEqual(await handleReviewerRequest(parsed('resolve', { receipt }), r.authority, () => 9999),
    { ok: true, result: { kind: 'resolution', receipt, resolvedAt: 9876 } });
  assert.equal(r.calls.filter(call => call.startsWith('resolve:')).length, 1);
  r.setEvidence(null);
  assert.deepEqual(await handleReviewerRequest(parsed('resolve', { receipt }), r.authority), reviewError('NOT_FOUND'));
  assert.equal(r.calls.filter(call => call.startsWith('resolve:')).length, 1);
  r.setEvidence({ ...report });
  r.authority.resolveReport = async () => { r.setEvidence(null); };
  assert.deepEqual(await handleReviewerRequest(parsed('resolve', { receipt }), r.authority), reviewError('UNCONFIRMED'));
  r.setEvidence({ ...report });
  r.authority.resolveReport = async () => {};
  assert.deepEqual(await handleReviewerRequest(parsed('resolve', { receipt }), r.authority), reviewError('UNCONFIRMED'));
  r.setEvidence({ ...report });
  r.authority.resolveReport = async () => { r.authority.reportEvidence = async () => { throw new PublicProfileSafetyError(404, 'PROFILE_NOT_FOUND'); }; };
  assert.deepEqual(await handleReviewerRequest(parsed('resolve', { receipt }), r.authority), reviewError('UNCONFIRMED'));
  r.authority.reportEvidence = async () => { throw new Error('private data'); };
  assert.deepEqual(await handleReviewerRequest(parsed('resolve', { receipt }), r.authority), reviewError('UNAVAILABLE'));
});

test('response bounds preserve a single sanitized JSON envelope', () => {
  const valid = reviewError('CONFLICT');
  assert.equal(encodeReviewerResponse(valid), '{"ok":false,"error":{"code":"CONFLICT","outcome":"NOT_APPLIED"}}\n');
  const huge: ReviewerResponse = { ok: true, result: { kind: 'queue', next: 42, candidates: [{ accountId: 42, digest, name: 'a'.repeat(REVIEW_RESPONSE_BYTES) }] } };
  assert.deepEqual(JSON.parse(encodeReviewerResponse(huge)), reviewError('UNAVAILABLE'));
  assert.deepEqual(JSON.parse(encodeReviewerResponse(huge, true)), reviewError('UNCONFIRMED'));
});

test('reviewer credential input is private, bounded and never follows a symlink', { skip: process.platform === 'win32' }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'reviewer-secret-qa-'));
  try {
    const file = join(root, 'fixture-password'), link = join(root, 'link');
    await writeFile(file, 'fixture-password\n', { mode: 0o600 });
    assert.equal(privateReviewerPassword(file), 'fixture-password');
    await symlink(file, link);
    assert.throws(() => privateReviewerPassword(link));
    await chmod(file, 0o644);
    assert.throws(() => privateReviewerPassword(file));
    await chmod(file, 0o600);
    await writeFile(file, 'a'.repeat(1025));
    assert.throws(() => privateReviewerPassword(file));
  } finally { await rm(root, { recursive: true, force: true }); }
});
