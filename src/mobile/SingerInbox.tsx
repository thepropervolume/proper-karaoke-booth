import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { IonIcon } from '@ionic/react';
import { checkmarkDone, closeOutline, notificationsOutline, musicalNotesOutline, megaphoneOutline, radioOutline } from 'ionicons/icons';
import { parseSingerInboxEvents, SINGER_INBOX_ID, singerInboxTitle, type SingerInboxKind } from '../domain/singer-inbox';
import type { GuestSnapshot, GuestView } from '../remote/client';
import { push, type NativePushNotification } from './BackgroundAlertsControl';
import { listenForNativeAppState } from './native-room-invite';
import type { SingerNoticeDetail } from './singer-notifications';
import { clearInboxStorage, inboxDigest, legacyIncomingNotices, loadInbox, mergeInbox, OwnRequestNoticeTracker, parseInboxPush, readInbox,
  receiveInbox, saveInbox, type InboxEntry, type InboxNotice, type InboxState } from './singer-inbox-state';
import './singer-inbox.css';

type InboxInput = {
  ownerKey?: string;
  accountToken?: string;
  accountPresent: boolean;
  joined: boolean;
  roomKey?: string;
  snapshot?: GuestSnapshot | null;
  offers?: GuestView['songOffers'];
  enabled: boolean;
  systemMessage?: string;
};
type Scope = { identity: string; storageKey: string; inbox: InboxState };
const freshToastMs = 5 * 60_000;

function inboxIdentity(input: InboxInput, rememberedRoom: string): string {
  if (!input.enabled) return '';
  if (input.accountPresent) return input.ownerKey && SINGER_INBOX_ID.test(input.ownerKey)
    ? 'account:' + input.ownerKey : input.accountToken ? 'session:' + input.accountToken : '';
  return input.joined ? rememberedRoom : 'guest-device';
}

export function useSingerInbox(input: InboxInput) {
  const roomIdentity = useRef('');
  if (!input.joined) roomIdentity.current = '';
  else if (input.snapshot && input.roomKey) roomIdentity.current = JSON.stringify(['guest-room', input.roomKey,
    input.snapshot.showId, input.snapshot.hostEpoch, input.snapshot.singerId]);
  // A stale snapshot does not erase the last confirmed identity. A switched room is fenced.
  else if (input.roomKey && roomIdentity.current && JSON.parse(roomIdentity.current)[1] !== input.roomKey) roomIdentity.current = '';
  const roomAccount = useRef<{ room: string; token?: string; owner?: string } | undefined>(undefined);
  if (!roomIdentity.current) roomAccount.current = undefined;
  else if (roomAccount.current?.room !== roomIdentity.current) {
    roomAccount.current = { room: roomIdentity.current, token: input.accountToken, owner: input.ownerKey };
  }
  const boundRoom = roomAccount.current;
  // A room entered anonymously remains an installation-scoped inbox until
  // a new authenticated admission. Signing in must not copy those notices
  // to an account, nor make them disappear from the active room.
  const roomScoped = !!input.accountPresent && !!boundRoom && !boundRoom.token && !boundRoom.owner;
  const identity = roomScoped && input.enabled ? roomIdentity.current : inboxIdentity(input, roomIdentity.current);
  const roomAccountCurrent = !!boundRoom && (roomScoped || boundRoom.token === input.accountToken ||
    (!!boundRoom.owner && boundRoom.owner === input.ownerKey));
  if (roomAccountCurrent && !roomScoped && boundRoom && input.ownerKey) boundRoom.owner = input.ownerKey;
  const context = useRef({ ...input, identity, roomAccountCurrent });
  context.current = { ...input, identity, roomAccountCurrent };
  const [scope, setScope] = useState<Scope | null>(null);
  const currentScope = useRef<Scope | null>(null);
  const deletedIdentities = useRef(new Set<string>());
  const pending = useRef<{ identity: string; entries: InboxEntry[] }>({ identity: '', entries: [] });
  const [toast, setToast] = useState<{ identity: string; notice: InboxNotice } | null>(null);
  const [tracker] = useState(() => new OwnRequestNoticeTracker());
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const receive = useCallback((expected: string, entries: InboxEntry[]) => {
    if (!alive.current || !expected || context.current.identity !== expected || deletedIdentities.current.has(expected) || !entries.length) return;
    const current = currentScope.current;
    if (current?.identity !== expected) {
      if (pending.current.identity !== expected) pending.current = { identity: expected, entries: [] };
      pending.current.entries = [...pending.current.entries, ...entries].slice(-200);
      return;
    }
    const result = receiveInbox(current.inbox, entries);
    if (current.inbox === result.state) return;
    const next = { ...current, inbox: result.state };
    currentScope.current = next; setScope(next); saveInbox(next.storageKey, next.inbox);
    const now = Date.now();
    const latest = result.added.filter(entry => entry.createdAt > now - freshToastMs && entry.createdAt <= now + 60_000)
      .sort((a, b) => b.createdAt - a.createdAt)[0];
    if (latest && !document.hidden) setToast({ identity: expected, notice: latest });
  }, []);

  useEffect(() => {
    currentScope.current = null;
    const previousPending = input.accountToken && identity.startsWith('account:') &&
      pending.current.identity === 'session:' + input.accountToken ? pending.current.entries : [];
    if (pending.current.identity !== identity) pending.current = { identity, entries: [] };
    setToast(null);
    if (!identity) return;
    let stopped = false;
    async function activate() {
      const key = await inboxDigest(identity);
      if (stopped || !alive.current || context.current.identity !== identity || deletedIdentities.current.has(identity)) return;
      let saved = loadInbox(key);
      // Session-bound local changes can move only after this same token resolves a verified owner.
      if (identity.startsWith('account:') && input.accountToken) {
        const previousKey = await inboxDigest('session:' + input.accountToken);
        if (stopped || !alive.current || context.current.identity !== identity || context.current.accountToken !== input.accountToken ||
            deletedIdentities.current.has(identity)) return;
        saved = mergeInbox(saved, loadInbox(previousKey));
        if (saveInbox(key, saved)) clearInboxStorage(previousKey);
      }
      const next = { identity, storageKey: key, inbox: saved };
      currentScope.current = next; setScope(next);
      const entries = [...previousPending, ...(pending.current.identity === identity ? pending.current.entries : [])];
      pending.current = { identity, entries: [] };
      receive(identity, entries);
    }
    void activate().catch(() => {});
    return () => { stopped = true; };
  }, [identity, input.accountToken, receive]);

  const capture = useCallback((notice: SingerNoticeDetail) => {
    const current = context.current, expected = identity;
    if (!expected || current.identity !== expected || (current.joined && !current.roomAccountCurrent &&
        notice.kind !== 'favorite-room' && notice.kind !== 'nearby-room')) return;
    const snapshot = current.snapshot, roomKey = current.roomKey;
    async function add() {
      let seed = JSON.stringify(['local', notice.kind, roomKey, snapshot?.hostEpoch, notice.key]);
      if (notice.kind === 'favorite-room' && notice.roomInstance) seed = 'tpv-push-favorite-v1:' + notice.roomInstance;
      if (notice.kind === 'my-turn' && notice.position === 1 && notice.requestId && snapshot && roomKey) {
        const generation = roomKey.slice(roomKey.lastIndexOf(':') + 1);
        const event = await inboxDigest('tpv-push-turn-v1:' + generation + ':' + snapshot.hostEpoch + ':' + notice.requestId);
        seed = 'tpv-push-event-v1:' + roomKey + ':' + event;
      }
      const id = await inboxDigest(seed);
      receive(expected, [{ id, kind: notice.kind, title: notice.title, body: notice.body, createdAt: Date.now(), source: 'local' }]);
    }
    void add().catch(() => {});
  }, [identity, receive]);

  useEffect(() => {
    const { snapshot, offers, roomKey, joined } = input;
    if (!identity || !joined || !roomKey || !snapshot || !roomAccountCurrent) return;
    const events = parseSingerInboxEvents(snapshot.singerInbox);
    if (events) receive(identity, events.map(event => ({ ...event, title: singerInboxTitle(event.kind), source: 'host' })));
    else if (snapshot.singerInbox === undefined) void legacyIncomingNotices(snapshot, offers, roomKey)
      .then(entries => receive(identity, entries)).catch(() => {});
    const now = Date.now();
    for (const notice of tracker.observe(snapshot, roomKey)) void inboxDigest(notice.idSeed).then(id =>
      receive(identity, [{ id, kind: 'request-update', title: singerInboxTitle('request-update'),
        body: notice.body, createdAt: now, source: 'local' }])).catch(() => {});
  }, [identity, input.joined, input.roomKey, input.snapshot, input.offers, receive, tracker, roomAccountCurrent]);

  useEffect(() => {
    const message = input.systemMessage?.trim();
    if (!identity || !message || (input.joined && !roomAccountCurrent)) return;
    const body = [...message.replace(/[\u0000-\u001f\u007f]/g, ' ')].slice(0, 140).join('');
    void inboxDigest(JSON.stringify(['system', input.roomKey, body])).then(id => receive(identity,
      [{ id, kind: 'system', title: singerInboxTitle('system'), body, createdAt: Date.now(), source: 'local' }])).catch(() => {});
  }, [identity, input.systemMessage, input.roomKey, input.joined, roomAccountCurrent, receive]);

  useEffect(() => {
    const owner = input.ownerKey;
    if (!identity.startsWith('account:') || !owner || !SINGER_INBOX_ID.test(owner) || !Capacitor.isNativePlatform() ||
        !Capacitor.isPluginAvailable('PushNotifications')) return;
    let stopped = false;
    const deliver = (event: NativePushNotification) => {
      if (stopped || context.current.identity !== identity || context.current.ownerKey !== owner) return;
      const entry = parseInboxPush(event.data, owner);
      if (entry) receive(identity, [entry]);
    };
    const received = push.addListener('pushNotificationReceived', deliver);
    const acted = push.addListener('pushNotificationActionPerformed', event => deliver(event.notification));
    void received.catch(() => {}); void acted.catch(() => {});
    const remove = listenForNativeAppState(active => {
      if (active && !stopped) void push.getDeliveredNotifications().then(result =>
        result.notifications.forEach(deliver)).catch(() => {});
    });
    return () => { stopped = true; remove();
      void received.then(handle => handle.remove()).catch(() => {});
      void acted.then(handle => handle.remove()).catch(() => {}); };
  }, [identity, input.ownerKey, receive]);

  const markRead = useCallback((id?: string) => {
    const current = currentScope.current;
    if (!current || current.identity !== context.current.identity) return;
    const next = { ...current, inbox: readInbox(current.inbox, id) };
    currentScope.current = next; setScope(next); saveInbox(next.storageKey, next.inbox);
  }, []);
  const clearDeletedAccount = useCallback(() => {
    const current = context.current;
    if (!current.accountPresent || !current.identity) return;
    const namespaces = new Set([current.identity, ...(current.accountToken ? ['session:' + current.accountToken] : []),
      ...(current.ownerKey && SINGER_INBOX_ID.test(current.ownerKey) ? ['account:' + current.ownerKey] : [])]);
    for (const namespace of namespaces) deletedIdentities.current.add(namespace);
    pending.current = { identity: '', entries: [] };
    const saved = currentScope.current;
    if (saved?.identity === current.identity) clearInboxStorage(saved.storageKey);
    currentScope.current = null; setScope(null); setToast(null);
    for (const namespace of namespaces) void inboxDigest(namespace).then(clearInboxStorage).catch(() => {});
  }, []);
  const dismissToast = useCallback(() => setToast(null), []);
  const notices = scope?.identity === identity ? scope.inbox.notices : [];
  const shownToast = toast?.identity === identity ? notices.find(notice => notice.id === toast.notice.id) ?? toast.notice : null;
  useEffect(() => {
    if (!shownToast) return;
    const timer = window.setTimeout(dismissToast, 9_000);
    return () => window.clearTimeout(timer);
  }, [shownToast?.id, dismissToast]);
  return { notices, unreadCount: notices.filter(notice => notice.readAt === null).length, roomScoped,
    markRead, dismissToast, toast: shownToast, capture, clearDeletedAccount };
}

export type SingerInboxController = ReturnType<typeof useSingerInbox>;

function noticeIcon(kind: SingerInboxKind) {
  if (kind === 'dj-alert' || kind === 'system') return megaphoneOutline;
  if (kind === 'favorite-room' || kind === 'nearby-room') return radioOutline;
  return musicalNotesOutline;
}

function noticeTime(value: number): string {
  try { return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(value); }
  catch { return ''; }
}

export function SingerNotificationBadge({ count }: { count: number }) {
  return count > 0 ? <span className="singer-notification-badge" aria-hidden="true">{count > 99 ? '99+' : count}</span> : null;
}

export function SingerNotificationCenter({ controller, onOpenQueue, onOpenProfile }: {
  controller: SingerInboxController; onOpenQueue?: () => void; onOpenProfile?: (slug: string) => void;
}) {
  const { notices, unreadCount, markRead, roomScoped } = controller;
  return <section className="singer-notification-center" aria-label="Notifications">
    {roomScoped && <p className="mobile-quiet">Room notifications are available on this device.</p>}
    <div className="singer-inbox-toolbar">
      <p>{unreadCount ? unreadCount + (unreadCount === 1 ? ' unread notification' : ' unread notifications') : 'You’re all caught up.'}</p>
      {!!unreadCount && <button type="button" className="singer-inbox-read-all" onClick={() => markRead()}>
        <IonIcon icon={checkmarkDone} aria-hidden="true" /> Mark All Read
      </button>}
    </div>
    {!notices.length ? <div className="singer-inbox-empty">
      <IonIcon icon={notificationsOutline} aria-hidden="true" />
      <h3>No notifications yet</h3><p>Song requests, upcoming turns, room updates and messages will appear here.</p>
    </div> : <ul className="singer-inbox-list">
      {notices.map(item => <li key={item.id}>
        {item.actor && onOpenProfile ? <div className="singer-inbox-item" data-unread={item.readAt === null}>
          <span className="singer-inbox-icon"><IonIcon icon={noticeIcon(item.kind)} aria-hidden="true" /></span>
          <span className="singer-inbox-content">
            <button type="button" className="singer-inbox-read-title"
              aria-label={(item.readAt === null ? 'Mark as read. ' : '') + item.title + '. ' + item.body}
              onClick={() => markRead(item.id)}><strong>{item.title}</strong></button>
            <span className="singer-inbox-actor-message">
              <button type="button" className="singer-inbox-actor" aria-label={'View ' + item.actor.name + '’s profile'}
                onClick={() => { markRead(item.id); onOpenProfile(item.actor!.profileSlug); }}>{item.actor.name}</button>{' '}{item.actor.message}
            </span>
            <time dateTime={new Date(item.createdAt).toISOString()}>{noticeTime(item.createdAt)}</time>
          </span>
          {item.readAt === null && <span className="singer-inbox-dot" aria-hidden="true" />}
        </div> :
        <button className="singer-inbox-item" data-unread={item.readAt === null} type="button" onClick={() => markRead(item.id)}
          aria-label={(item.readAt === null ? 'Mark as read. ' : '') + item.title + '. ' + item.body}>
          <span className="singer-inbox-icon"><IonIcon icon={noticeIcon(item.kind)} aria-hidden="true" /></span>
          <span className="singer-inbox-content"><strong>{item.title}</strong><span>{item.body}</span>
            <time dateTime={new Date(item.createdAt).toISOString()}>{noticeTime(item.createdAt)}</time></span>
          {item.readAt === null && <span className="singer-inbox-dot" aria-hidden="true" />}
        </button>}
      </li>)}
    </ul>}
    {onOpenQueue && notices.some(item => item.kind.startsWith('offer-') || item.kind === 'my-turn') &&
      <button type="button" className="singer-inbox-queue" onClick={onOpenQueue}>View Queue &amp; Song Requests</button>}
  </section>;
}

export function SingerNotificationToast({ controller, onOpenNotifications, onOpenProfile }: {
  controller: SingerInboxController; onOpenNotifications: () => void; onOpenProfile?: (slug: string) => void;
}) {
  const notice = controller.toast;
  if (!notice) return null;
  return <aside className="singer-notification-toast" aria-label="New notification">
    <IonIcon icon={noticeIcon(notice.kind)} aria-hidden="true" />
    <div className="singer-notification-toast-content" role="status">
      <strong>{notice.title}</strong><p>{notice.actor && onOpenProfile ? <>
        <button type="button" className="singer-inbox-actor" aria-label={'View ' + notice.actor.name + '’s profile'}
          onClick={() => { controller.markRead(notice.id); controller.dismissToast(); onOpenProfile(notice.actor!.profileSlug); }}>{notice.actor.name}</button>{' '}{notice.actor.message}
      </> : notice.body}</p>
      <button type="button" onClick={() => { controller.dismissToast(); onOpenNotifications(); }}>View Notifications</button>
    </div>
    <button type="button" className="singer-notification-toast-close" aria-label="Dismiss notification" onClick={controller.dismissToast}>
      <IonIcon icon={closeOutline} aria-hidden="true" />
    </button>
  </aside>;
}
