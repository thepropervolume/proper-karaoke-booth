import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { IonIcon, IonSelect, IonSelectOption, IonToggle } from '@ionic/react';
import { notificationsOutline } from 'ionicons/icons';
import type { GuestSnapshot } from '../remote/client';
import { roomSlug, type DiscoveredRoom } from './discovery';
import { lookupInternetSingerRoom, InternetSessionEnded } from '../remote/internet-transport';
import { mobileFetch } from './api';
import { advanceSingerNoticeInvitation, parseSingerNoticePreferences, SingerNoticeTracker,
  FavoriteRoomNoticeTracker, type FavoriteRoom, type SingerNoticeInvitation, type SingerNoticePreferences,
  type SingerNoticeDetail } from './singer-notifications';
import './singer-notifications.css';

type DisplayPermission = 'prompt' | 'prompt-with-rationale' | 'granted' | 'denied';
type DevicePermission = DisplayPermission | 'checking' | 'unavailable';
interface LocalNotificationsPlugin {
  checkPermissions(): Promise<{ display: DisplayPermission }>;
  requestPermissions(): Promise<{ display: DisplayPermission }>;
  areEnabled(): Promise<{ value: boolean }>;
  schedule(options: { notifications: { id: number; title: string; body: string }[] }): Promise<unknown>;
}
const localNotifications = registerPlugin<LocalNotificationsPlugin>('LocalNotifications');
const PREFERENCES_KEY = 'tpv-singer-notifications-v1';
const INVITATION_KEY = 'tpv-singer-notifications-invitation-seen-v1';
const usable = () => Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('LocalNotifications');
const canRequestPermission = (state: DevicePermission) => state === 'prompt' || state === 'prompt-with-rationale';
let invitationSeenInThisLaunch = false;

function readInvitation(): SingerNoticeInvitation {
  try {
    if (localStorage.getItem(INVITATION_KEY) === 'yes') return 'dismissed';
  } catch { /* The current launch still remembers showing the invitation. */ }
  return invitationSeenInThisLaunch ? 'dismissed' : 'waiting';
}

function rememberInvitation() {
  invitationSeenInThisLaunch = true;
  try { localStorage.setItem(INVITATION_KEY, 'yes'); }
  catch { /* Storage can be unavailable; keep the current launch's decision. */ }
}

function readPreferences() {
  try { return parseSingerNoticePreferences(localStorage.getItem(PREFERENCES_KEY)); }
  catch { return parseSingerNoticePreferences(null); }
}
async function permission(): Promise<DevicePermission> {
  if (!usable()) return 'unavailable';
  try {
    const { display } = await localNotifications.checkPermissions();
    return display === 'granted' && Capacitor.getPlatform() === 'android' && !(await localNotifications.areEnabled()).value ? 'denied' : display;
  } catch { return 'unavailable'; }
}

type SingerNotificationInput = {
  snapshot?: GuestSnapshot | null;
  nearby: readonly DiscoveredRoom[];
  joined: boolean;
  enabled: boolean;
  invitationBlocked?: boolean;
  favoriteRooms?: readonly FavoriteRoom[];
  onNotice?: (notice: SingerNoticeDetail) => void;
};

export function useSingerNotifications({ snapshot, nearby, joined, enabled, invitationBlocked = false, favoriteRooms = [], onNotice }: SingerNotificationInput) {
  const [preferences, setPreferences] = useState(readPreferences);
  const [permissionState, setPermission] = useState<DevicePermission>(usable() ? 'checking' : 'unavailable');
  const [visible, setVisible] = useState(() => document.visibilityState === 'visible');
  const [invitation, setInvitation] = useState(readInvitation);
  const [prompting, setPrompting] = useState(false);
  const alive = useRef(true);
  const permissionRequest = useRef(0);
  const [tracker] = useState(() => new SingerNoticeTracker());
  const [favoriteTracker] = useState(() => new FavoriteRoomNoticeTracker());
  const favoriteSignature = JSON.stringify(favoriteRooms.map(({ slug, name }) => ({ slug, name })));
  const counter = useRef(Date.now() % 1_000_000_000);
  const destination = joined ? JSON.stringify([snapshot?.showId, snapshot?.hostEpoch, snapshot?.singerId]) : 'nearby';
  const scheduleState = useRef({ enabled, preferences, visible, destination });
  scheduleState.current = { enabled, preferences, visible, destination };

  const refreshPermission = useCallback(async () => {
    const request = ++permissionRequest.current;
    const state = await permission();
    if (alive.current && request === permissionRequest.current) setPermission(state);
    return state;
  }, []);

  useEffect(() => {
    alive.current = true;
    const onVisibility = () => {
      const onScreen = document.visibilityState === 'visible';
      setVisible(onScreen);
      if (onScreen) void refreshPermission();
    };
    onVisibility();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onVisibility);
    return () => {
      alive.current = false;
      ++permissionRequest.current;
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onVisibility);
    };
  }, [refreshPermission]);

  useEffect(() => {
    try { localStorage.setItem(PREFERENCES_KEY, JSON.stringify(preferences)); }
    catch { /* Preferences still work until the app closes. */ }
  }, [preferences]);

  const invitationAllowed = enabled && usable() && !preferences.enabled && visible &&
    !invitationBlocked && canRequestPermission(permissionState);
  useEffect(() => {
    setInvitation(current => advanceSingerNoticeInvitation(current,
      { snapshot, nearby, joined, active: enabled && usable() }, invitationAllowed));
  }, [enabled, invitationAllowed, joined, nearby, snapshot]);
  const markInvitationSeen = useCallback(() => {
    rememberInvitation();
    setInvitation(current => current === 'offered' ? 'seen' : current);
  }, []);

  useEffect(() => {
    // A device permission controls OS presentation, not the app's private notification center.
    const deviceEnabled = preferences.enabled && permissionState === 'granted';
    const observed = tracker.observeDetailed({ snapshot, nearby, joined, active: enabled && visible }, onNotice
      ? { ...preferences, enabled: true, nearby: true, ready: true, turn: preferences.turn || 1 }
      : { ...preferences, enabled: deviceEnabled });
    for (const notice of observed) onNotice?.(notice);
    const alerts = observed.filter(notice => deviceEnabled &&
      (notice.kind !== 'nearby-room' || preferences.nearby) &&
      (notice.kind !== 'request-ready' || preferences.ready) &&
      (notice.kind !== 'my-turn' || !!preferences.turn && (notice.position ?? Infinity) <= preferences.turn));
    if (!alerts.length) return;
    void permission().then(state => {
      const current = scheduleState.current;
      if (!alive.current || state !== 'granted' || !current.enabled || !current.preferences.enabled ||
          !current.visible || current.destination !== destination || current.preferences !== preferences || document.visibilityState !== 'visible') return;
      const notifications = alerts.map(alert => {
        counter.current = (counter.current + 1) % 1_000_000_000;
        return { title: alert.title, body: alert.body, id: counter.current + 1 };
      });
      return localNotifications.schedule({ notifications });
    }).catch(() => {});
  }, [snapshot, nearby, joined, enabled, visible, preferences, permissionState, destination, tracker, onNotice]);

  const favoriteDeviceAlerts = preferences.enabled && preferences.favoriteRooms === true && permissionState === 'granted';
  const favoriteAlerts = enabled && visible && !joined && (!!onNotice || favoriteDeviceAlerts);
  useEffect(() => {
    favoriteTracker.reset();
    if (!favoriteAlerts) return;
    const favorites = (JSON.parse(favoriteSignature) as FavoriteRoom[]).filter(room =>
      roomSlug(room.slug) === room.slug && !!room.name.trim());
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let offset = 0;
    async function scan() {
      if (!active || document.visibilityState !== 'visible') return;
      const batch = favorites.slice(offset, offset + 12);
      offset = (offset + batch.length) % Math.max(1, favorites.length);
      for (const favorite of batch) {
        if (!active || document.visibilityState !== 'visible') return;
        let instance: string | null;
        try {
          const room = await lookupInternetSingerRoom(favorite.slug, mobileFetch);
          instance = room.online ? room.roomId + ':' + room.generation : null;
        } catch (error) {
          if (!(error instanceof InternetSessionEnded)) continue; // Network failures are not closed rooms.
          instance = null;
        }
        if (!active || document.visibilityState !== 'visible') return;
        const notice = favoriteTracker.observeDetailed({ ...favorite, instance });
        if (!notice) continue;
        onNotice?.(notice);
        if (!favoriteDeviceAlerts || await permission() !== 'granted') continue;
        if (!active || document.visibilityState !== 'visible' || !scheduleState.current.enabled ||
            !scheduleState.current.preferences.enabled || !scheduleState.current.preferences.favoriteRooms ||
            scheduleState.current.destination !== 'nearby') continue;
        counter.current = (counter.current + 1) % 1_000_000_000;
        try { await localNotifications.schedule({ notifications: [{ title: notice.title, body: notice.body, id: counter.current + 1 }] }); }
        catch { /* Device alerts are best effort. */ }
      }
      if (active) timer = setTimeout(() => void scan(), 120_000);
    }
    void scan();
    return () => { active = false; if (timer) clearTimeout(timer); };
  }, [favoriteAlerts, favoriteDeviceAlerts, favoriteSignature, favoriteTracker, onNotice]);

  async function enableDeviceAlerts(): Promise<void> {
    if (!usable() || prompting) return;
    dismissInvitation();
    setPrompting(true);
    try {
      const state = await permission();
      if (canRequestPermission(state)) await localNotifications.requestPermissions();
      if (await refreshPermission() === 'granted' && alive.current) setPreferences(current => ({ ...current, enabled: true }));
    } catch {
      if (alive.current) setPermission('unavailable');
    } finally {
      if (alive.current) setPrompting(false);
    }
  }

  function setOption<K extends keyof SingerNoticePreferences>(key: K, value: SingerNoticePreferences[K]): void {
    setPreferences(current => ({ ...current, [key]: value }));
  }

  function dismissInvitation(): void {
    rememberInvitation();
    setInvitation('dismissed');
  }

  return {
    preferences, permission: permissionState, prompting, enable: enableDeviceAlerts, setOption,
    invitationVisible: (invitation === 'offered' || invitation === 'seen') && invitationAllowed,
    markInvitationSeen, dismissInvitation,
  };
}

type Controller = ReturnType<typeof useSingerNotifications>;

export function SingerNotificationInvitation({ controller }: { controller: Controller }) {
  const heading = useId();
  const card = useRef<HTMLElement>(null);
  const { invitationVisible, markInvitationSeen } = controller;
  useEffect(() => {
    const node = card.current;
    if (!invitationVisible || !node || typeof IntersectionObserver === 'undefined') return;
    // Rendering below the room hero doesn't mean the singer has seen the invitation.
    const observer = new IntersectionObserver(entries => {
      if (!node.isConnected || document.visibilityState !== 'visible' ||
          !entries.some(entry => entry.isIntersecting && entry.intersectionRatio >= .5)) return;
      markInvitationSeen();
      observer.disconnect();
    }, { threshold: .5 });
    observer.observe(node);
    return () => observer.disconnect();
  }, [invitationVisible, markInvitationSeen]);
  if (!invitationVisible) return null;
  return <aside className="singer-notification-invitation" ref={card} aria-labelledby={heading}>
    <h2 id={heading}>Know when you’re up</h2>
    <div className="singer-notification-invitation-illustration" aria-hidden="true">
      <IonIcon icon={notificationsOutline} />
    </div>
    <p>While KaraBooth is open, get alerts for your turn, song request updates, and nearby rooms.</p>
    <div className="singer-notification-invitation-actions">
      <button type="button" className="mobile-primary" onClick={() => void controller.enable()}>Turn On Notifications</button>
      <button type="button" onClick={controller.dismissInvitation}>Not Now</button>
    </div>
  </aside>;
}

export function SingerNotificationSettings({ controller }: { controller: Controller }) {
  const { preferences, permission, prompting, enable, setOption } = controller;
  if (permission === 'unavailable') return <p className="mobile-quiet">{Capacitor.isNativePlatform()
    ? 'Device alerts are unavailable in this build.'
    : 'Device alerts require the installed Booth app for iPhone or Android.'}</p>;
  return <div className="singer-notification-settings">
    <p className="mobile-quiet">Get alerts for your turn, available requests, nearby rooms, and favorite rooms while Booth is open. Alerts are silent in kiosk mode.</p>
    {permission === 'checking' && <p role="status">Checking notification settings…</p>}
    {permission === 'denied' && <p role="status">Allow notifications for Booth in your device’s Settings to receive these alerts.</p>}
    {preferences.enabled ?
      <button type="button" className="singer-secondary-action" onClick={() => setOption('enabled', false)}>Turn Off Device Alerts</button> :
      permission !== 'checking' && permission !== 'denied' && <button type="button" className="singer-primary-action" disabled={prompting}
        onClick={() => void enable()}>{prompting ? 'Checking…' : 'Enable Device Alerts'}</button>}
    <IonSelect interface="action-sheet" label="Remind me before my turn" labelPlacement="stacked" value={preferences.turn}
      onIonChange={event => setOption('turn', event.detail.value)}>
      <IonSelectOption value={0}>Off</IonSelectOption>
      <IonSelectOption value={1}>1 song away</IonSelectOption>
      <IonSelectOption value={2}>2 songs away</IonSelectOption>
      <IonSelectOption value={3}>3 songs away</IonSelectOption>
    </IonSelect>
    <IonToggle className="singer-settings-toggle" checked={preferences.ready}
      onIonChange={event => setOption('ready', event.detail.checked)}>A song request becomes available</IonToggle>
    <IonToggle className="singer-settings-toggle" checked={preferences.nearby}
      onIonChange={event => setOption('nearby', event.detail.checked)}>A karaoke room appears on my Wi-Fi</IonToggle>
    <IonToggle className="singer-settings-toggle" checked={preferences.favoriteRooms === true}
      onIonChange={event => setOption('favoriteRooms', event.detail.checked)}>A favorite room opens</IonToggle>
  </div>;
}
