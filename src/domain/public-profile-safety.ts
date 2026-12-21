import { isSongbookOperationId, isSongbookPublicId } from './singer-songbook';

export const PUBLIC_PROFILE_RULES_VERSION = '2026-12-21';
export const PUBLIC_PROFILE_REASONS = ['harassment', 'threats', 'inappropriate', 'spam', 'other'] as const;
export type PublicProfileReason = typeof PUBLIC_PROFILE_REASONS[number];
export type PublicProfilePublication = 'private' | 'needs-consent' | 'pending' | 'published' | 'suspended';
export type PublicProfileBlock = { id: string; name: string };
export type PublicProfileSafetyStatus = { publication: PublicProfilePublication; consent: boolean; blocked: PublicProfileBlock[] };
export const isPublicProfileContentHash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
export type PublicProfileSafetyAction = { action: 'consent'; version: typeof PUBLIC_PROFILE_RULES_VERSION } |
  { action: 'report'; slug: string; contentHash: string; requestId: string; reason: PublicProfileReason; details: string } |
  { action: 'block'; slug: string } | { action: 'unblock'; id: string };

const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const fields = (value: Record<string, unknown>, keys: string[]) => Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const text = (value: unknown, max: number, allowEmpty = false): value is string =>
  typeof value === 'string' && value === value.trim() && value.length <= max && (allowEmpty || !!value) && !/[\x00-\x1f\x7f\ufffd]/u.test(value);
const isReason = (value: unknown): value is PublicProfileReason => PUBLIC_PROFILE_REASONS.some(reason => reason === value);

export function parsePublicProfileSafetyAction(value: unknown): PublicProfileSafetyAction | null {
  if (!object(value)) return null;
  if (value.action === 'consent' && fields(value, ['action', 'version']) && value.version === PUBLIC_PROFILE_RULES_VERSION)
    return { action: value.action, version: value.version };
  if (value.action === 'report' && fields(value, ['action', 'slug', 'contentHash', 'requestId', 'reason', 'details']) && isSongbookPublicId(value.slug) &&
      isPublicProfileContentHash(value.contentHash) && isSongbookOperationId(value.requestId) && isReason(value.reason) && text(value.details, 1000, true))
    return { action: value.action, slug: value.slug, contentHash: value.contentHash, requestId: value.requestId, reason: value.reason, details: value.details };
  if (value.action === 'block' && fields(value, ['action', 'slug']) && isSongbookPublicId(value.slug))
    return { action: value.action, slug: value.slug };
  if (value.action === 'unblock' && fields(value, ['action', 'id']) && isSongbookPublicId(value.id))
    return { action: value.action, id: value.id };
  return null;
}

export function parsePublicProfileSafetyStatus(value: unknown): PublicProfileSafetyStatus | null {
  if (!object(value) || !fields(value, ['publication', 'consent', 'blocked']) || typeof value.consent !== 'boolean' ||
      !['private', 'needs-consent', 'pending', 'published', 'suspended'].some(state => state === value.publication) ||
      !Array.isArray(value.blocked) || value.blocked.length > 200) return null;
  const blocked: PublicProfileBlock[] = [];
  for (const entry of value.blocked) {
    if (!object(entry) || !fields(entry, ['id', 'name']) || !isSongbookPublicId(entry.id) || !text(entry.name, 60)) return null;
    blocked.push({ id: entry.id, name: entry.name });
  }
  return { publication: value.publication as PublicProfilePublication, consent: value.consent, blocked };
}

