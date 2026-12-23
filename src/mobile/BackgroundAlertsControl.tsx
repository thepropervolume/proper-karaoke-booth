import React, { useEffect, useRef, useState } from 'react';
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import type { SignedInAccount } from './account';
import { mobileJson } from './api';
import { listenForNativeAppState } from './native-room-invite';
import { hasPushChoices, isPushDeviceToken, isPushPlatform, PUSH_INSTALLATION, type PushChoices, type PushPlatform } from '../domain/background-alerts';

type ReceivePermission = 'prompt' | 'prompt-with-rationale' | 'granted' | 'denied';
export type NativePushNotification = { data?: unknown };
interface PushPlugin {
  checkPermissions(): Promise<{ receive: ReceivePermission }>;
  requestPermissions(): Promise<{ receive: ReceivePermission }>;
  register(): Promise<void>;
  unregister(): Promise<void>;
  createChannel(options: { id: string; name: string; importance: 4; visibility: 0 }): Promise<void>;
  addListener(event: 'registration', listener: (token: { value: string }) => void): Promise<PluginListenerHandle>;
  addListener(event: 'registrationError', listener: () => void): Promise<PluginListenerHandle>;
  addListener(event: 'pushNotificationReceived', listener: (notification: NativePushNotification) => void): Promise<PluginListenerHandle>;
  addListener(event: 'pushNotificationActionPerformed', listener: (event: { notification: NativePushNotification }) => void): Promise<PluginListenerHandle>;
  getDeliveredNotifications(): Promise<{ notifications: NativePushNotification[] }>;
}
export const push = registerPlugin<PushPlugin>('PushNotifications');
const androidConfig = registerPlugin<{ status(): Promise<{ configured: boolean }> }>('TPVBackgroundPush');
const route = '/v1/mobile/account/push/';
const installationKey = 'tpv-background-push-installation-v1', choicesKey = 'tpv-background-push-consent-v1';
const pendingRemovalKey = 'tpv-background-push-removal-v1';
const defaultChoices: PushChoices = { favoriteRooms: true, myTurn: true };
const initialChoice = () => ({ ...defaultChoices });
type Consent = PushChoices & { owner: string };
let serial = Promise.resolve(), consentGeneration = 0;
let enrollment: { owner: string; token: string } | undefined;
function queueWrite(action: () => Promise<void>): Promise<void> {
  const task = serial.then(action);
  serial = task.catch(() => {});
  return task;
}
function availablePlatform(): PushPlatform | undefined {
  const platform = Capacitor.getPlatform();
  return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('PushNotifications') && isPushPlatform(platform) ? platform : undefined;
}
async function nativeConfigured(platform: PushPlatform): Promise<boolean> {
  if (platform === 'ios') return true;
  return Capacitor.isPluginAvailable('TPVBackgroundPush') && (await androidConfig.status()).configured === true;
}
function readConsent(): Consent | null {
  try {
    const value = JSON.parse(localStorage.getItem(choicesKey) ?? 'null') as Consent | null;
    return value && /^[0-9a-f]{64}$/.test(value.owner) && typeof value.favoriteRooms === 'boolean' &&
      typeof value.myTurn === 'boolean' && (value.songRequests === undefined || typeof value.songRequests === 'boolean') &&
      (value.djAlerts === undefined || typeof value.djAlerts === 'boolean') && hasPushChoices(value) ? value : null;
  } catch { return null; }
}
function installationId(create: boolean): string | undefined {
  try {
    const current = localStorage.getItem(installationKey);
    if (current && PUSH_INSTALLATION.test(current)) return current;
    if (!create) return;
    const id = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replaceAll('+', '-').replaceAll('/', '_').replace(/=$/, '');
    localStorage.setItem(installationKey, id);
    if (localStorage.getItem(installationKey) === id) return id;
  } catch { /* Consent needs a recoverable installation id. */ }
}
async function tokenForDevice(platform: PushPlatform): Promise<string> {
  let accept!: (value: string) => void, fail!: (error: Error) => void;
  const result = new Promise<string>((resolve, reject) => { accept = resolve; fail = reject; });
  // Attach a handler immediately; native registrationError can be delivered before register resolves.
  void result.catch(() => {});
  const handles: PluginListenerHandle[] = [];
  const timeout = setTimeout(() => fail(new Error('Registration timed out.')), 15_000);
  try {
    handles.push(await push.addListener('registration', ({ value }) => {
      if (isPushDeviceToken(platform, value)) accept(value);
      else fail(new Error('Invalid device token.'));
    }));
    handles.push(await push.addListener('registrationError', () => fail(new Error('Registration unavailable.'))));
    if (platform === 'android') await push.createChannel({ id: 'tpv-room-alerts', name: 'KaraBooth room alerts', importance: 4, visibility: 0 });
    void push.register().catch(() => fail(new Error('Registration unavailable.')));
    return await result;
  } finally { clearTimeout(timeout); await Promise.all(handles.map(handle => handle.remove().catch(() => {}))); }
}

/** Remove consent immediately, queue server removal after any in-flight enrollment, and unregister with the OS. */
export async function unregisterBackgroundAlerts(token?: string, ownerHint?: string): Promise<boolean> {
  consentGeneration++;
  const consent = readConsent(), hadConsent = !!consent;
  const id = installationId(false);
  const removalOwner = consent?.owner ?? ownerHint ?? (enrollment?.token === token ? enrollment?.owner : undefined);
  try { if (removalOwner) localStorage.setItem(pendingRemovalKey, removalOwner); } catch {}
  try { localStorage.removeItem(choicesKey); } catch { /* Session deletion still cascades. */ }
  if (!hadConsent && !id) return true;
  const native = availablePlatform() ? push.unregister().then(() => true, () => false) : Promise.resolve(true);
  let server = !token || !id;
  await queueWrite(async () => {
    if (!token || !id) return;
    try { await mobileJson(route + 'unregister', { installationId: id }, { token, signal: AbortSignal.timeout(5000) }); server = true; }
    catch { /* Native unregister and logout remain independent recovery mechanisms. */ }
  });
  const nativeReady = await native;
  if (token && server && nativeReady) try { localStorage.removeItem(pendingRemovalKey); } catch {}
  return nativeReady && server;
}

type AlertState = 'unavailable' | 'checking' | 'ready' | 'working' | 'registered' | 'error';
export function useBackgroundAlerts(session?: SignedInAccount | null) {
  const platform = availablePlatform(), [state, setState] = useState<AlertState>(platform ? 'checking' : 'unavailable');
  const [selected, setSelected] = useState(initialChoice), [active, setActive] = useState<PushChoices | null>(null);
  const [message, setMessage] = useState(''), [removalPending, setRemovalPending] = useState(false);
  const [inboxSupported, setInboxSupported] = useState(false);
  const inboxCapability = useRef(false);
  const sessionRef = useRef(session), ownerRef = useRef<string | null>(null), running = useRef(false), lastChecked = useRef(0), supported = useRef(false);
  const previousIdentity = useRef<{ token: string; owner: string } | null>(null);
  const mounted = useRef(true), refreshRef = useRef<(() => Promise<void>) | null>(null);
  sessionRef.current = session;
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const matches = (token: string, generation: number) => mounted.current && sessionRef.current?.token === token && consentGeneration === generation;

  async function registerCurrent(choices: PushChoices, explicit: boolean, token: string, owner: string) {
    if (!platform || running.current || !supported.current || !hasPushChoices(choices)) return;
    const generation = consentGeneration, id = installationId(true);
    if (!id) { setState('error'); setMessage('Device storage is unavailable. Try again.'); return; }
    running.current = true; enrollment = { owner, token }; setState('working'); setMessage('');
    let writeAttempted = false;
    try {
      let permission = (await push.checkPermissions()).receive;
      if (explicit && (permission === 'prompt' || permission === 'prompt-with-rationale')) permission = (await push.requestPermissions()).receive;
      if (!matches(token, generation)) return;
      if (permission !== 'granted') {
        await unregisterBackgroundAlerts(token, owner);
        if (sessionRef.current?.token === token && mounted.current) {
          setActive(null); setState('error'); setMessage('Allow notifications in your device settings to receive background alerts.');
        }
        return;
      }
      const deviceToken = await tokenForDevice(platform);
      if (!matches(token, generation)) return;
      await queueWrite(async () => {
        if (!matches(token, generation)) return;
        writeAttempted = true;
        await mobileJson(route + 'register', { installationId: id, ownerKey: owner, platform, deviceToken, ...choices }, { token });
        if (!matches(token, generation)) return;
        // Persist only the opt-in and isolated owner fingerprint; provider token stays out of browser storage.
        const saved = readConsent();
        // An older server receives the old request schema while the previously explicit
        // per-device choices remain recoverable if the newer service comes back.
        const remembered = !inboxCapability.current && saved?.owner === owner
          ? { songRequests: saved.songRequests, djAlerts: saved.djAlerts, ...choices } : choices;
        localStorage.setItem(choicesKey, JSON.stringify({ owner, ...remembered }));
        if (readConsent()?.owner !== owner) throw new Error('Consent was not saved.');
        try { localStorage.removeItem(pendingRemovalKey); } catch {}
        setActive({ ...choices }); setState('registered'); lastChecked.current = Date.now();
      });
    } catch {
      if (matches(token, generation)) {
        setState('error'); setMessage('Background alerts could not be registered. Try again.');
        // A failed enrollment with no prior consent must not leave OS registration enabled.
        if (readConsent()?.owner !== owner) {
          const removed = await unregisterBackgroundAlerts(token, owner);
          if (!removed && mounted.current && sessionRef.current?.token === token) setRemovalPending(true);
        }
      }
    } finally {
      if (!matches(token, generation) && writeAttempted) {
        // A stale enrollment may have committed before the account changed.
        // Remove its session-bound row without touching the next account's consent.
        await queueWrite(async () => {
          try { await mobileJson(route + 'unregister', { installationId: id }, { token, signal: AbortSignal.timeout(5000) }); }
          catch { if (!readConsent()) try { localStorage.setItem(pendingRemovalKey, owner); } catch {} }
        });
      }
      if (!matches(token, generation) && !readConsent()) await push.unregister().catch(() => {});
      if (enrollment?.token === token) enrollment = undefined;
      running.current = false;
      if (sessionRef.current?.token !== token) void refreshRef.current?.();
    }
  }

  useEffect(() => {
    supported.current = false; inboxCapability.current = false; setInboxSupported(false);
    ownerRef.current = null; setActive(null); setSelected(initialChoice()); setMessage(''); setRemovalPending(false);
    if (!platform || !session) { setState('unavailable'); return; }
    const token = session.token;
    let stopped = false;
    const refresh = async () => {
      if (stopped || running.current || !mounted.current || sessionRef.current?.token !== token) return;
      const generation = consentGeneration;
      try {
        if (!await nativeConfigured(platform)) { if (!stopped && matches(token, generation)) setState('unavailable'); return; }
        const result = await mobileJson(route + 'status', undefined, { token }) as { enabled?: unknown; platforms?: unknown; ownerKey?: unknown; inboxEvents?: unknown } | null;
        if (stopped || !matches(token, generation)) return;
        if (typeof result?.ownerKey !== 'string' || !/^[a-f0-9]{64}$/.test(result.ownerKey)) throw new Error('Invalid enrollment identity.');
        const owner = result.ownerKey, priorIdentity = previousIdentity.current;
        ownerRef.current = owner; previousIdentity.current = { token, owner };
        supported.current = result.enabled === true && Array.isArray(result.platforms) && result.platforms.includes(platform);
        const extended = result.inboxEvents === true && supported.current;
        inboxCapability.current = extended; setInboxSupported(extended);
        const consent = readConsent();
        const choicesFor = (value: Consent): PushChoices => ({ favoriteRooms: value.favoriteRooms, myTurn: value.myTurn,
          ...(extended ? { songRequests: value.songRequests === true, djAlerts: value.djAlerts === true } : {}) });
        if (consent?.owner === owner) {
          const choices = choicesFor(consent);
          setSelected(choices); setActive(choices);
        }
        if (localStorage.getItem(pendingRemovalKey) === owner && !consent) {
          const removed = await unregisterBackgroundAlerts(token, owner);
          if (!removed) { setRemovalPending(true); setState('error'); setMessage('Server removal could not be confirmed. Retry when connected.'); return; }
          setRemovalPending(false);
          if (!stopped) void refresh();
          return;
        }
        if (consent && consent.owner !== owner) {
          // An account replaced under the same email requires new explicit consent.
          // If the previous live session is known, remove its enrollment; otherwise stop OS delivery.
          await unregisterBackgroundAlerts(priorIdentity?.owner === consent.owner ? priorIdentity.token : undefined);
          if (stopped || sessionRef.current?.token !== token) return;
          setActive(null);
        }
        if (!supported.current) { setState('unavailable'); return; }
        if (!consent || consent.owner !== owner) {
          setSelected({ ...initialChoice(), ...(extended ? { songRequests: true, djAlerts: true } : {}) });
          setState('ready'); return;
        }
        const choices = choicesFor(consent);
        setSelected(choices); setActive(choices);
        if (!hasPushChoices(choices)) { setState('ready'); return; }
        if (Date.now() - lastChecked.current >= 12 * 60 * 60_000) await registerCurrent(choices, false, token, owner);
        else setState('registered');
      } catch { if (!stopped && mounted.current && sessionRef.current?.token === token) setState('unavailable'); }
    };
    lastChecked.current = 0;
    refreshRef.current = refresh;
    setState('checking'); void refresh();
    const remove = listenForNativeAppState(active => { if (active && Date.now() - lastChecked.current > 60_000) void refresh(); });
    const online = () => { if (!document.hidden) void refresh(); };
    window.addEventListener('online', online);
    return () => { stopped = true; if (refreshRef.current === refresh) refreshRef.current = null; remove(); window.removeEventListener('online', online); };
  }, [platform, session?.token]);

  function enable() {
    const current = sessionRef.current, owner = ownerRef.current;
    if (current && owner) {
      const choices = inboxCapability.current ? selected : { favoriteRooms: selected.favoriteRooms, myTurn: selected.myTurn };
      void registerCurrent(choices, true, current.token, owner);
    }
  }
  async function disable() {
    const token = sessionRef.current?.token;
    if (running.current) return;
    setState('working'); setMessage(''); setActive(null);
    const success = await unregisterBackgroundAlerts(token, ownerRef.current ?? undefined);
    if (!mounted.current || sessionRef.current?.token !== token) return;
    setRemovalPending(!success);
    setState(success ? supported.current ? 'ready' : 'unavailable' : 'error');
    setMessage(success ? 'Background alerts are off on this device.' : 'Background alerts are off locally. Server removal could not be confirmed.');
  }
  return { show: !!platform && !!session && (state !== 'unavailable' || !!active || removalPending), state, selected, setSelected, active, message, removalPending, inboxSupported, enable, disable };
}

export function BackgroundAlertsControl({ controller }: { controller: ReturnType<typeof useBackgroundAlerts> }) {
  if (!controller.show) return null;
  const { state, selected, active, message } = controller;
  const busy = state === 'working' || state === 'checking';
  const changed = !active || active.favoriteRooms !== selected.favoriteRooms || active.myTurn !== selected.myTurn ||
    !!active.songRequests !== !!selected.songRequests || !!active.djAlerts !== !!selected.djAlerts;
  return <section className="singer-notification-settings" aria-label="Background alerts">
    <h3>Background alerts</h3>
    <p className="mobile-quiet">Get alerts on this device while KaraBooth is closed or in the background. Notifications contain no song or singer details.</p>
    {!controller.removalPending && <><label className="mobile-check"><input type="checkbox" disabled={busy} checked={selected.favoriteRooms}
      onChange={event => controller.setSelected(previous => ({ ...previous, favoriteRooms: event.target.checked }))} /> Favorite rooms opening</label>
    <label className="mobile-check"><input type="checkbox" disabled={busy} checked={selected.myTurn}
      onChange={event => controller.setSelected(previous => ({ ...previous, myTurn: event.target.checked }))} /> My turn in a room</label>
    {controller.inboxSupported && <>
      <label className="mobile-check"><input type="checkbox" disabled={busy} checked={selected.songRequests === true}
        onChange={event => controller.setSelected(previous => ({ ...previous, songRequests: event.target.checked }))} /> Song requests and responses</label>
      <label className="mobile-check"><input type="checkbox" disabled={busy} checked={selected.djAlerts === true}
        onChange={event => controller.setSelected(previous => ({ ...previous, djAlerts: event.target.checked }))} /> DJ Direct Alerts and app notices</label>
    </>}
    <button type="button" className="singer-primary-action" disabled={busy || state === 'unavailable' || !hasPushChoices(selected) || !changed && state === 'registered'}
      onClick={controller.enable}>{busy ? 'Checking…' : active ? 'Save Background Alerts' : 'Enable Background Alerts'}</button></>}
    {state === 'unavailable' && <p role="status">The background alert service is unavailable.</p>}
    {controller.removalPending && <button type="button" className="singer-secondary-action" disabled={busy} onClick={() => void controller.disable()}>Retry Removing Alerts</button>}
    {active && <button type="button" className="singer-secondary-action" disabled={busy} onClick={() => void controller.disable()}>Turn Off Background Alerts</button>}
    {state === 'registered' && <p role="status">Background alerts are enabled on this device.</p>}
    {!!message && <p role="status">{message}</p>}
  </section>;
}
