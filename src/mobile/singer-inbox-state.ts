import { isSingerInboxKind, isSingerInboxText, isSingerInboxTimestamp, isSingerOfferNotice, parseSingerInboxActor, SINGER_INBOX_ID, singerInboxTitle,
  type SingerInboxActor, type SingerInboxKind } from '../domain/singer-inbox';
import type { GuestSnapshot, GuestView } from '../remote/client';

export type InboxNotice = { id: string; kind: SingerInboxKind; title: string; body: string; createdAt: number;
  source: 'push' | 'local' | 'host'; readAt: number | null; actor?: SingerInboxActor };
export type InboxEntry = Omit<InboxNotice, 'readAt'>;
export type InboxState = { notices: InboxNotice[]; seen: string[] };
const MAX_NOTICES = 200, MAX_SEEN = 1000;
export const emptyInbox = (): InboxState => ({ notices: [], seen: [] });
const STORAGE_PREFIX = 'tpv-singer-inbox-v1:';
const sourcePriority = { push: 0, local: 1, host: 2 } as const;
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

export async function inboxDigest(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

export function parseInboxState(raw: string | null): InboxState {
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (!record(parsed) || !Array.isArray(parsed.notices) || !Array.isArray(parsed.seen)) return emptyInbox();
    const notices: InboxNotice[] = [], ids = new Set<string>();
    for (const value of parsed.notices.slice(0, MAX_NOTICES)) {
      if (!record(value) || typeof value.id !== 'string' || !SINGER_INBOX_ID.test(value.id) || ids.has(value.id) ||
          !isSingerInboxKind(value.kind) || !isSingerInboxText(value.title, 120) || !isSingerInboxText(value.body) ||
          !isSingerInboxTimestamp(value.createdAt) || value.readAt !== null && !isSingerInboxTimestamp(value.readAt) ||
          (value.source !== 'push' && value.source !== 'local' && value.source !== 'host')) continue;
      ids.add(value.id);
      const actor = value.source === 'host' && isSingerOfferNotice(value.kind) && parseSingerInboxActor(value.actor);
      notices.push({ id: value.id, kind: value.kind, title: value.title, body: value.body, createdAt: value.createdAt,
        readAt: value.readAt, source: value.source, ...(actor && { actor }) });
    }
    const history = new Set<string>(parsed.seen.slice(-MAX_SEEN).filter((key): key is string =>
      typeof key === 'string' && SINGER_INBOX_ID.test(key)));
    for (const notice of notices) history.add(notice.id);
    return { notices: notices.sort((a, b) => b.createdAt - a.createdAt), seen: [...history].slice(-MAX_SEEN) };
  } catch { return emptyInbox(); }
}

export function loadInbox(scope: string): InboxState {
  try { return parseInboxState(localStorage.getItem(STORAGE_PREFIX + scope)); }
  catch { return emptyInbox(); }
}

export function saveInbox(scope: string, state: InboxState) {
  try { localStorage.setItem(STORAGE_PREFIX + scope, JSON.stringify(state)); return true; }
  catch { return false; /* The current app session still retains its inbox. */ }
}

export function clearInboxStorage(scope: string) {
  try { localStorage.removeItem(STORAGE_PREFIX + scope); }
  catch {}
}

/** A verified host event can replace a generic provider placeholder, preserving read state. */
export function receiveInbox(state: InboxState, entries: readonly InboxEntry[]): { state: InboxState; added: InboxNotice[] } {
  const seen = new Set(state.seen), notices = new Map(state.notices.map(item => [item.id, item]));
  const added: InboxNotice[] = [];
  let changed = false;
  for (const entry of entries) {
    if (!SINGER_INBOX_ID.test(entry.id) || !isSingerInboxKind(entry.kind) ||
        !isSingerInboxText(entry.title, 120) || !isSingerInboxText(entry.body) || !isSingerInboxTimestamp(entry.createdAt)) continue;
    if (entry.actor && (entry.source !== 'host' || !isSingerOfferNotice(entry.kind) || !parseSingerInboxActor(entry.actor))) continue;
    const current = notices.get(entry.id);
    if (current) {
      if (sourcePriority[entry.source] > sourcePriority[current.source] && current.kind === entry.kind) {
        notices.set(entry.id, { ...entry, readAt: current.readAt });
        changed = true;
      } else if (entry.source === 'host' && current.source === 'host' && current.kind === entry.kind &&
          JSON.stringify(current.actor) !== JSON.stringify(entry.actor)) {
        // Current room authority may withdraw the optional public identity after moderation or a block.
        const { actor: _previous, ...saved } = current;
        notices.set(entry.id, { ...saved, ...(entry.actor && { actor: entry.actor }) });
        changed = true;
      }
      continue;
    }
    if (seen.has(entry.id)) continue;
    changed = true;
    const notice = { ...entry, readAt: null };
    seen.add(entry.id); notices.set(entry.id, notice); added.push(notice);
  }
  if (!changed) return { state, added };
  return { state: { notices: [...notices.values()].sort((a, b) => b.createdAt - a.createdAt).slice(0, MAX_NOTICES),
    seen: [...seen].slice(-MAX_SEEN) }, added };
}

export function readInbox(state: InboxState, id?: string, now = Date.now()): InboxState {
  if (!state.notices.some(notice => notice.readAt === null && (!id || notice.id === id))) return state;
  return { ...state, notices: state.notices.map(notice => notice.readAt === null && (!id || notice.id === id)
    ? { ...notice, readAt: now } : notice) };
}

/** The caller has established that the session and account scopes are the same owner. */
export function mergeInbox(state: InboxState, session: InboxState): InboxState {
  if (!session.notices.length && !session.seen.length) return state;
  const result = receiveInbox(state, session.notices).state;
  const saved = new Map(session.notices.map(notice => [notice.id, notice]));
  return {
    notices: result.notices.map(notice => {
      const readAt = saved.get(notice.id)?.readAt;
      return readAt != null && (notice.readAt == null || readAt > notice.readAt)
        ? { ...notice, readAt } : notice;
    }),
    seen: [...new Set([...session.seen, ...result.seen])].slice(-MAX_SEEN),
  };
}

/** Fallback from older hosts is limited to genuinely incoming pending offers. */
export async function legacyIncomingNotices(snapshot: GuestSnapshot, board: GuestView['songOffers'], roomKey: string, now = Date.now()): Promise<InboxEntry[]> {
  if (snapshot.singerInbox !== undefined || !board || board.revision < snapshot.revision) return [];
  return Promise.all(board.offers.filter(offer => offer.status === 'offered' && offer.direction === 'incoming').map(async offer => ({
    id: await inboxDigest(JSON.stringify(['legacy-offer', roomKey, snapshot.showId, snapshot.hostEpoch, snapshot.singerId, offer.id])),
    kind: 'offer-received' as const, title: singerInboxTitle('offer-received'),
    body: [...(offer.requester + ' requested ' + offer.title + '.')].slice(0, 150).join('').trim(),
    createdAt: now, source: 'local' as const,
  })));
}

/** Never guess an offer's response from its absence or closed status. */
export class OwnRequestNoticeTracker {
  private identity = '';
  private revision = -1;
  private previous = new Map<string, GuestSnapshot['requests'][number]['status']>();

  observe(snapshot: GuestSnapshot, roomKey: string): { idSeed: string; body: string }[] {
    const identity = JSON.stringify([roomKey, snapshot.showId, snapshot.hostEpoch, snapshot.singerId]);
    if (identity !== this.identity) { this.identity = identity; this.revision = -1; this.previous.clear(); }
    if (snapshot.revision < this.revision) return [];
    const baseline = this.revision === -1;
    this.revision = snapshot.revision;
    const events: { idSeed: string; body: string }[] = [];
    for (const request of snapshot.requests) {
      const previous = this.previous.get(request.id);
      if (!baseline && previous === 'pending' && (request.status === 'accepted' || request.status === 'rejected')) {
        const title = request.title?.slice(0, 180).trim() || 'Your song';
        events.push({ idSeed: JSON.stringify([identity, request.id, request.status]),
          body: title + (request.status === 'accepted' ? ' has been added to the queue.' : ' was not accepted by the host.') });
      }
      this.previous.set(request.id, request.status);
    }
    while (this.previous.size > 150) this.previous.delete(this.previous.keys().next().value!);
    return events;
  }
}

/** Push payloads must belong to the current verified account. Old generic
 * provider notifications have no account or event fence and never enter the inbox. */
export function parseInboxPush(value: unknown, ownerKey: string, now = Date.now()): InboxEntry | null {
  if (!record(value) || !SINGER_INBOX_ID.test(ownerKey) || value.ownerKey !== ownerKey ||
      typeof value.eventKey !== 'string' || !SINGER_INBOX_ID.test(value.eventKey)) return null;
  const kind = value.kind;
  if (kind !== 'favorite-room' && kind !== 'my-turn' && kind !== 'offer-received' &&
      kind !== 'offer-accepted' && kind !== 'offer-declined' && kind !== 'dj-alert' && kind !== 'system') return null;
  const bodies = {
    'favorite-room': 'Open KaraBooth to see your favorite rooms.',
    'my-turn': 'Open KaraBooth to check the current queue.',
    'offer-received': 'Open KaraBooth to see the song request.',
    'offer-accepted': 'A singer accepted your song request.',
    'offer-declined': 'A singer declined your song request.',
    'dj-alert': 'Open KaraBooth to read the DJ’s message.',
    system: 'Open KaraBooth to view the notice.',
  };
  return { id: value.eventKey, kind, title: singerInboxTitle(kind), body: bodies[kind],
    createdAt: now, source: 'push' };
}
