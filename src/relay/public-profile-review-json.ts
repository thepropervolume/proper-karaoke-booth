import { isPublicProfileContentHash, PUBLIC_PROFILE_REASONS, type PublicProfileReason, type PublicProfilePublication } from '../domain/public-profile-safety';
import { isSongbookPublicId, parsePublicSingerProfile, type PublicSingerProfile } from '../domain/singer-songbook';
import { publicProfileDigest, PublicProfileSafetyError, type MySqlPublicProfileSafety } from './public-profile-safety';

export const REVIEW_REQUEST_BYTES = 4096;
export const REVIEW_RESPONSE_BYTES = 4 * 1024 * 1024;
const SCAN_LIMIT = 50;

export type ReviewerRequest =
  | { version: 1; operation: 'queue'; params: { afterAccountId?: number } }
  | { version: 1; operation: 'show' | 'suspend' | 'resume'; params: { accountId: number } }
  | { version: 1; operation: 'approve'; params: { accountId: number; digest: string } }
  | { version: 1; operation: 'reports'; params: { afterReceipt?: string } }
  | { version: 1; operation: 'report' | 'resolve'; params: { receipt: string } };

type QueueEntry = { accountId: number; digest: string; name: string };
type ReportEntry = { receipt: string; accountId: number; slug: string; contentHash: string; reason: PublicProfileReason; details: string; createdAt: number };
export type ReviewerResult =
  | { kind: 'queue'; next: number | null; candidates: QueueEntry[] }
  | { kind: 'candidate'; accountId: number; state: PublicProfilePublication; consent: boolean; suspended: boolean; digest: string; profile: PublicSingerProfile }
  | { kind: 'reports'; next: string | null; reports: ReportEntry[] }
  | { kind: 'report'; receipt: string; accountId: number; contentHash: string; reason: PublicProfileReason; details: string; createdAt: number; resolvedAt: number | null; profile: PublicSingerProfile }
  | { kind: 'decision'; accountId: number; decision: 'approve'; applied: true; reviewedDigest: string }
  | { kind: 'decision'; accountId: number; decision: 'suspend' | 'resume'; applied: true }
  | { kind: 'resolution'; receipt: string; resolvedAt: number };

type NotApplied = 'INVALID_REQUEST' | 'NOT_FOUND' | 'CONFLICT' | 'UNAVAILABLE';
export type ReviewerResponse = { ok: true; result: ReviewerResult } |
  { ok: false; error: { code: NotApplied; outcome: 'NOT_APPLIED' } | { code: 'UNCONFIRMED'; outcome: 'UNCONFIRMED' } };
export type ReviewerAuthority = Pick<MySqlPublicProfileSafety, 'reviewQueue' | 'reviewCandidate' | 'reviewDecision' | 'reports' | 'reportEvidence' | 'resolveReport'>;

export const reviewError = (code: NotApplied | 'UNCONFIRMED'): ReviewerResponse => ({
  ok: false, error: code === 'UNCONFIRMED' ? { code, outcome: 'UNCONFIRMED' } : { code, outcome: 'NOT_APPLIED' },
});
const success = (result: ReviewerResult): ReviewerResponse => ({ ok: true, result });

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const exact = (value: Record<string, unknown>, fields: string[]): boolean =>
  Object.keys(value).length === fields.length && fields.every(key => Object.hasOwn(value, key));
const accountId = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 0xffffffff;
const timestamp = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const safeText = (value: unknown, limit: number, empty = false): value is string =>
  typeof value === 'string' && value.length <= limit && value === value.trim() && (empty || !!value) && !/[\x00-\x1f\x7f]/u.test(value);
const reason = (value: unknown): value is PublicProfileReason => PUBLIC_PROFILE_REASONS.some(item => item === value);
const publication = (value: unknown): value is PublicProfilePublication =>
  ['private', 'needs-consent', 'pending', 'published', 'suspended'].some(state => state === value);

/** JSON.parse validates syntax; this secondary token pass detects duplicate decoded object keys. */
function uniqueJsonKeys(text: string): boolean {
  const scopes: Set<string>[] = [];
  for (const match of text.matchAll(/"(?:[^"\\]|\\[\s\S])*"|\{|\}/gu)) {
    const token = match[0];
    if (token === '{') scopes.push(new Set());
    else if (token === '}') scopes.pop();
    else if (/^\s*:/u.test(text.slice(match.index + token.length))) {
      const keys = scopes.at(-1);
      const key = JSON.parse(token) as string;
      if (!keys || keys.has(key)) return false;
      keys.add(key);
    }
  }
  return scopes.length === 0;
}

/** Only the restricted local gateway sends this inner request. Actor and external correlation remain in the gateway. */
export function parseReviewerRequest(bytes: Uint8Array): ReviewerRequest | null {
  if (!bytes.byteLength || bytes.byteLength > REVIEW_REQUEST_BYTES) return null;
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    const value: unknown = JSON.parse(text);
    if (!uniqueJsonKeys(text) || !record(value) || !exact(value, ['version', 'operation', 'params']) || value.version !== 1 || !record(value.params)) return null;
    const { operation, params } = value;
    if (operation === 'queue') {
      if (exact(params, [])) return { version: 1, operation, params: {} };
      if (exact(params, ['afterAccountId']) && accountId(params.afterAccountId))
        return { version: 1, operation, params: { afterAccountId: params.afterAccountId } };
    }
    if (operation === 'reports') {
      if (exact(params, [])) return { version: 1, operation, params: {} };
      if (exact(params, ['afterReceipt']) && isSongbookPublicId(params.afterReceipt))
        return { version: 1, operation, params: { afterReceipt: params.afterReceipt } };
    }
    if ((operation === 'show' || operation === 'suspend' || operation === 'resume') && exact(params, ['accountId']) && accountId(params.accountId))
      return { version: 1, operation, params: { accountId: params.accountId } };
    if (operation === 'approve' && exact(params, ['accountId', 'digest']) && accountId(params.accountId) && isPublicProfileContentHash(params.digest))
      return { version: 1, operation, params: { accountId: params.accountId, digest: params.digest } };
    if ((operation === 'report' || operation === 'resolve') && exact(params, ['receipt']) && isSongbookPublicId(params.receipt))
      return { version: 1, operation, params: { receipt: params.receipt } };
    return null;
  } catch { return null; }
}

function verifiedProfile(value: unknown, digest: unknown): PublicSingerProfile {
  const profile = parsePublicSingerProfile(value);
  if (!profile || !isPublicProfileContentHash(digest) || publicProfileDigest(profile) !== digest) throw new Error('Invalid projection.');
  return profile;
}
function queueResult(value: Awaited<ReturnType<ReviewerAuthority['reviewQueue']>>, after: number): ReviewerResult {
  if (!Array.isArray(value.candidates) || value.candidates.length > SCAN_LIMIT ||
      value.next !== null && (!accountId(value.next) || value.next <= after)) throw new Error('Invalid queue page.');
  let previous = after;
  const candidates = value.candidates.map(entry => {
    if (!accountId(entry.accountId) || entry.accountId <= previous || value.next === null || entry.accountId > value.next ||
        !isPublicProfileContentHash(entry.digest) || !safeText(entry.name, 120)) throw new Error('Invalid candidate metadata.');
    previous = entry.accountId;
    return { accountId: entry.accountId, digest: entry.digest, name: entry.name };
  });
  return { kind: 'queue', next: value.next, candidates };
}
function candidateResult(value: NonNullable<Awaited<ReturnType<ReviewerAuthority['reviewCandidate']>>>, id: number): ReviewerResult {
  const profile = verifiedProfile(value.profile, value.digest);
  if (value.accountId !== id || !publication(value.state) || typeof value.consent !== 'boolean' ||
      typeof value.suspended !== 'boolean' || value.suspended !== (value.state === 'suspended') ||
      !isPublicProfileContentHash(value.digest)) throw new Error('Invalid candidate metadata.');
  return { kind: 'candidate', accountId: id, state: value.state, consent: value.consent, suspended: value.suspended, digest: value.digest, profile };
}
function reportMetadata(value: unknown): Omit<ReportEntry, 'slug'> {
  if (!record(value) || !accountId(value.accountId) || !isSongbookPublicId(value.receipt) || !isPublicProfileContentHash(value.contentHash) ||
      !reason(value.reason) || !safeText(value.details, 1000, true) || value.details.includes('\ufffd') || !timestamp(value.createdAt)) throw new Error('Invalid report metadata.');
  return { receipt: value.receipt, accountId: value.accountId, contentHash: value.contentHash,
    reason: value.reason, details: value.details, createdAt: value.createdAt };
}
function reportPage(value: unknown, after: string): ReviewerResult {
  if (!Array.isArray(value) || value.length > SCAN_LIMIT) throw new Error('Invalid report page.');
  let previous = after;
  const reports = value.map(entry => {
    const metadata = reportMetadata(entry);
    if (!isSongbookPublicId(entry.slug) || metadata.receipt <= previous) throw new Error('Invalid report cursor.');
    previous = metadata.receipt;
    return { ...metadata, slug: entry.slug };
  });
  return { kind: 'reports', next: reports.length === SCAN_LIMIT ? reports.at(-1)!.receipt : null, reports };
}
function reportResult(value: NonNullable<Awaited<ReturnType<ReviewerAuthority['reportEvidence']>>>, receipt: string): Extract<ReviewerResult, {kind: 'report'}> {
  const metadata = reportMetadata(value);
  if (metadata.receipt !== receipt || value.resolvedAt !== null && !timestamp(value.resolvedAt)) throw new Error('Invalid report evidence.');
  return { kind: 'report', ...metadata, resolvedAt: value.resolvedAt, profile: verifiedProfile(value.profile, metadata.contentHash) };
}

/** No retries. A failed read before a mutation is categorically different from a lost commit response. */
export async function handleReviewerRequest(request: ReviewerRequest, authority: ReviewerAuthority, now: () => number = Date.now): Promise<ReviewerResponse> {
  let dispatched = false;
  try {
    switch (request.operation) {
      case 'queue': {
        const after = request.params.afterAccountId ?? 0;
        return success(queueResult(await authority.reviewQueue(after), after));
      }
      case 'show': {
        const id = request.params.accountId;
        const candidate = await authority.reviewCandidate(id);
        return candidate ? success(candidateResult(candidate, id)) : reviewError('NOT_FOUND');
      }
      case 'reports': {
        const after = request.params.afterReceipt ?? '';
        return success(reportPage(await authority.reports(after), after));
      }
      case 'report': {
        const { receipt } = request.params;
        const evidence = await authority.reportEvidence(receipt);
        return evidence ? success(reportResult(evidence, receipt)) : reviewError('NOT_FOUND');
      }
      case 'approve': {
        const { accountId, digest } = request.params;
        dispatched = true;
        await authority.reviewDecision(accountId, 'approve', digest);
        return success({ kind: 'decision', accountId, decision: 'approve', reviewedDigest: digest, applied: true });
      }
      case 'suspend':
      case 'resume': {
        const { accountId } = request.params;
        dispatched = true;
        await authority.reviewDecision(accountId, request.operation);
        return success({ kind: 'decision', accountId, decision: request.operation, applied: true });
      }
      case 'resolve': {
        const { receipt } = request.params;
        const before = await authority.reportEvidence(receipt);
        if (!before) return reviewError('NOT_FOUND');
        const original = reportResult(before, receipt);
        if (original.resolvedAt !== null) return success({ kind: 'resolution', receipt, resolvedAt: original.resolvedAt });
        const time = now();
        if (!timestamp(time)) return reviewError('UNAVAILABLE');
        dispatched = true;
        await authority.resolveReport(receipt, time);
        const after = await authority.reportEvidence(receipt);
        if (!after) return reviewError('UNCONFIRMED');
        const confirmed = reportResult(after, receipt);
        return confirmed.resolvedAt === null || confirmed.accountId !== original.accountId || confirmed.contentHash !== original.contentHash ||
          confirmed.reason !== original.reason || confirmed.details !== original.details || confirmed.createdAt !== original.createdAt ? reviewError('UNCONFIRMED')
          : success({ kind: 'resolution', receipt, resolvedAt: confirmed.resolvedAt });
      }
    }
  } catch (error) {
    if ((request.operation === 'approve' || request.operation === 'suspend' || request.operation === 'resume') && error instanceof PublicProfileSafetyError) {
      if (error.status === 404 && error.code === 'PROFILE_NOT_FOUND') return reviewError('NOT_FOUND');
      if (error.status === 409 && error.code === 'PROFILE_CHANGED_OR_UNAVAILABLE') return reviewError('CONFLICT');
    }
    return reviewError(dispatched ? 'UNCONFIRMED' : 'UNAVAILABLE');
  }
}

export function encodeReviewerResponse(response: ReviewerResponse, mutation = false): string {
  try {
    const json = JSON.stringify(response) + '\n';
    if (Buffer.byteLength(json, 'utf8') <= REVIEW_RESPONSE_BYTES) return json;
  } catch { /* Never print backend errors or partial review content. */ }
  return JSON.stringify(reviewError(mutation ? 'UNCONFIRMED' : 'UNAVAILABLE')) + '\n';
}
