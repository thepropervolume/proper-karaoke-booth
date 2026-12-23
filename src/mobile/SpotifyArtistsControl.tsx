import { useEffect, useRef, useState } from 'react';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { SPOTIFY_FLOW_ID, SPOTIFY_IMPORT_LIFETIME_MS, parseSpotifyArtists, parseSpotifySavedList,
  type SpotifyArtist, type SpotifySavedList } from '../domain/spotify-artists';
import { MobileHttpError, mobileJson } from './api';
import { listenForNativeAppState } from './native-room-invite';
import spotifyMark from '../../assets/branding/providers/spotify/Full_Logo_Black_RGB.svg?inline';
import './spotify-artists.css';

const browser = registerPlugin<{ open(options: { url: string }): Promise<void> }>('Browser');
const nativeSpotify = registerPlugin<{
  status(): Promise<{ supported: boolean }>;
  authorize(options: { operationId: string; accountToken: string }): Promise<{ status: string; reason?: unknown }>;
  cancel(options: { operationId: string }): Promise<void>;
}>('TPVSpotifyArtists');
const root = '/v1/mobile/account/spotify/v2/';
type Flow = { id: string; kind: 'browser' | 'native'; authorizationUrl?: string; deadline: number; artists?: SpotifyArtist[] };

function fromStart(value: unknown, kind: Flow['kind']): Flow {
  const result = value as { flowId?: unknown; authorizationUrl?: unknown; expiresAt?: unknown } | null;
  if (!result || typeof result.flowId !== 'string' || !SPOTIFY_FLOW_ID.test(result.flowId) ||
      !Number.isSafeInteger(result.expiresAt)) throw new Error('Invalid Spotify import response.');
  const deadline = Math.min(result.expiresAt as number, Date.now() + SPOTIFY_IMPORT_LIFETIME_MS);
  if (deadline <= Date.now()) throw new Error('Spotify import expired.');
  if (kind === 'native') return { id: result.flowId, kind, deadline };
  if (typeof result.authorizationUrl !== 'string' || result.authorizationUrl.length > 2048)
    throw new Error('Invalid Spotify authorization address.');
  const url = new URL(result.authorizationUrl);
  if (url.origin !== 'https://accounts.spotify.com' || url.pathname !== '/authorize' || url.username ||
      url.password || url.hash || url.searchParams.get('scope') !== 'user-top-read' ||
      url.searchParams.get('response_type') !== 'code' || url.searchParams.get('code_challenge_method') !== 'S256')
    throw new Error('Invalid Spotify authorization address.');
  return { id: result.flowId, kind, authorizationUrl: url.href, deadline };
}

function failure(reason: unknown): string {
  if (reason === 'denied') return 'Spotify authorization was declined. You can try again when you’re ready.';
  if (reason === 'spotify-rate-limited') return 'Spotify needs a little time before the next import. Try again later.';
  if (reason === 'spotify-access-restricted') return 'Spotify hasn’t granted KaraBooth access to this artist list yet.';
  if (reason === 'expired') return 'This Spotify import expired. Start a new import.';
  return 'Spotify is unavailable. Please try again later.';
}

// A verified account's deletion intent may survive offline use. Provider content never does.
function disconnectKey(ownerKey?: string): string | undefined {
  return ownerKey && /^[a-f0-9]{64}$/.test(ownerKey) ? 'tpv-spotify-disconnect:' + ownerKey : undefined;
}
function pendingIntent(key?: string): boolean {
  try { return !!key && localStorage.getItem(key) === 'yes'; } catch { return false; }
}
function rememberIntent(key: string | undefined, pending: boolean) {
  if (!key) return;
  try { if (pending) localStorage.setItem(key, 'yes'); else localStorage.removeItem(key); } catch { /* Current session still retries. */ }
}
export function clearSpotifyDisconnectIntent(ownerKey?: string) {
  rememberIntent(disconnectKey(ownerKey), false);
}

type Props = { token: string; ownerKey?: string };

/** Temporary account lists never pass through the offline Songbook. */
export function SpotifyArtistsControl({ token, ownerKey }: Props) {
  const [availability, setAvailability] = useState<'checking' | 'available' | 'disabled' | 'offline'>('checking');
  const [saved, setSaved] = useState<SpotifySavedList | null>(null);
  const [removalExpiresAt, setRemovalExpiresAt] = useState<number | null>(null);
  const [flow, setFlow] = useState<Flow | null>(null);
  const [busy, setBusy] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [disconnectPending, setDisconnectPending] = useState(false);
  const [disconnectConfirmed, setDisconnectConfirmed] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState(false);
  const [nativeAllowed, setNativeAllowed] = useState(false);
  const [importEpoch, setImportEpoch] = useState<string | null>(null);
  const [browserAlternative, setBrowserAlternative] = useState(false);
  const [renderOwner, setRenderOwner] = useState(token);
  const current = useRef<Flow | null>(null);
  const action = useRef<AbortController | null>(null);
  const statusRequest = useRef<AbortController | null>(null);
  const tokenRef = useRef(token);
  tokenRef.current = token;
  const intentKey = disconnectKey(ownerKey);
  const keyRef = useRef(intentKey);
  keyRef.current = intentKey;
  const pending = useRef(false);
  const disconnectRequest = useRef<AbortController | null>(null);
  const busyRef = useRef(false);
  const saving = useRef(false);
  const foreground = useRef(!document.hidden);
  const generation = useRef(0);

  function message(text: string, failed = false) { setNote(text); setError(failed); }
  function updateFlow(value: Flow | null) { current.current = value; setFlow(value); }
  function setActionBusy(value: boolean) { busyRef.current = value; setBusy(value); }

  function abandon(active: Flow | null, ownerToken: string) {
    if (!active) return;
    if (active.kind === 'native') void nativeSpotify.cancel({ operationId: active.id }).catch(() => {});
    void mobileJson(root + 'cancel', { flowId: active.id }, { token: ownerToken }).catch(() => {});
  }
  function cancel() {
    const active = current.current;
    if (active?.kind === 'native') setBrowserAlternative(true);
    action.current?.abort();
    updateFlow(null);
    saving.current = false;
    setActionBusy(false);
    message('');
    abandon(active, token);
  }

  async function refresh() {
    if (!foreground.current || pending.current || statusRequest.current) return;
    const request = new AbortController();
    statusRequest.current = request;
    const epoch = generation.current;
    try {
      const status = await mobileJson(root + 'status', undefined, { token, signal: request.signal }) as {
        enabled?: unknown; nativeAuth?: unknown; saved?: unknown; importEpoch?: unknown;
      } | null;
      if (request.signal.aborted || tokenRef.current !== token || generation.current !== epoch || !foreground.current || pending.current) return;
      if (typeof status?.enabled !== 'boolean' || status.saved !== null && !parseSpotifySavedList(status.saved))
        throw new Error('Invalid Spotify status.');
      const serverEpoch = typeof status.importEpoch === 'string' && SPOTIFY_FLOW_ID.test(status.importEpoch) ? status.importEpoch : null;
      if (status.enabled && !serverEpoch) throw new Error('Missing Spotify import epoch.');
      setImportEpoch(serverEpoch);
      setAvailability(status.enabled ? 'available' : 'disabled');
      setNativeAllowed(status.enabled && status.nativeAuth === true);
      const list = parseSpotifySavedList(status.saved);
      if (pendingIntent(keyRef.current)) { void disconnect(); return; }
      const unexpired = list && list.expiresAt > Date.now() ? list : null;
      if (unexpired) setDisconnectConfirmed(false);
      setRemovalExpiresAt(unexpired?.expiresAt ?? null);
      setSaved(status.enabled && keyRef.current ? unexpired : null);
      if (!status.enabled && (current.current || busyRef.current)) cancel();
    } catch (error) {
      if (!request.signal.aborted && generation.current === epoch && tokenRef.current === token && foreground.current) {
        setSaved(null);
        setImportEpoch(null);
        setNativeAllowed(false);
        if (current.current || busyRef.current) cancel();
        setAvailability(error instanceof MobileHttpError && [404, 501].includes(error.status) ? 'disabled' : 'offline');
      }
    } finally { if (statusRequest.current === request) statusRequest.current = null; }
  }

  async function disconnect() {
    if (disconnectRequest.current) return;
    generation.current++;
    action.current?.abort();
    statusRequest.current?.abort();
    statusRequest.current = null;
    const active = current.current;
    updateFlow(null);
    abandon(active, token);
    saving.current = false;
    setActionBusy(false);
    setSaved(null);
    setRemovalExpiresAt(null);
    setImportEpoch(null);
    pending.current = true;
    rememberIntent(keyRef.current, true);
    setDisconnectPending(true);
    setDisconnectConfirmed(false);
    setDisconnecting(true);
    message('');
    const request = new AbortController();
    disconnectRequest.current = request;
    try {
      const result = await mobileJson(root + 'disconnect', {}, { token, signal: request.signal }) as { ok?: unknown } | null;
      if (request.signal.aborted || tokenRef.current !== token) return;
      if (result?.ok !== true) throw new Error('Missing disconnect confirmation.');
      pending.current = false;
      rememberIntent(keyRef.current, false);
      setDisconnectPending(false);
      setDisconnectConfirmed(true);
      void refresh();
    } catch {
      // Keep removal pending until the account service confirms it.
    } finally {
      if (disconnectRequest.current === request) disconnectRequest.current = null;
      if (tokenRef.current === token && !request.signal.aborted) setDisconnecting(false);
    }
  }

  useEffect(() => {
    generation.current++;
    setRenderOwner(token);
    updateFlow(null);
    setSaved(null);
    setRemovalExpiresAt(null);
    setAvailability('checking');
    setNativeAllowed(false);
    setImportEpoch(null);
    setBrowserAlternative(false);
    saving.current = false;
    setActionBusy(false);
    setDisconnecting(false);
    setDisconnectConfirmed(false);
    message('');
    foreground.current = !document.hidden;
    pending.current = pendingIntent(keyRef.current);
    setDisconnectPending(pending.current);
    const update = () => { if (foreground.current) void (pending.current ? disconnect() : refresh()); };
    update();
    const setForeground = (value: boolean) => {
      foreground.current = value && !document.hidden;
      if (foreground.current) update();
      else {
        statusRequest.current?.abort();
        statusRequest.current = null;
        setSaved(null);
        // The authorization screen may suspend the app. Retain pending flow ID
        // only; discard personalized preview before leaving the foreground.
        if (current.current?.artists) {
          const preview = current.current;
          updateFlow(null);
          action.current?.abort();
          saving.current = false;
          setActionBusy(false);
          abandon(preview, token);
        }
      }
    };
    const visibility = () => setForeground(!document.hidden);
    const stopNative = listenForNativeAppState(setForeground);
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('online', update);
    const timer = window.setInterval(update, 30_000);
    return () => {
      generation.current++;
      action.current?.abort();
      statusRequest.current?.abort();
      disconnectRequest.current?.abort();
      statusRequest.current = null;
      disconnectRequest.current = null;
      const active = current.current;
      current.current = null;
      abandon(active, token);
      stopNative();
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('online', update);
      window.clearInterval(timer);
    };
  }, [token]);

  useEffect(() => {
    if (!intentKey) return;
    if (pending.current) rememberIntent(intentKey, true);
    else if (pendingIntent(intentKey)) void disconnect();
    else void refresh();
  }, [intentKey]);

  useEffect(() => {
    if (!removalExpiresAt) return;
    const timer = window.setTimeout(() => { setSaved(null); setRemovalExpiresAt(null); void refresh(); }, Math.max(0, removalExpiresAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [removalExpiresAt, token]);

  useEffect(() => {
    if (!flow) return;
    const active = flow;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let checking = false;
    const valid = () => !controller.signal.aborted && current.current?.id === active.id && tokenRef.current === token && !pending.current;
    const finish = (text: string) => {
      if (!valid() || saving.current) return;
      updateFlow(null);
      setActionBusy(false);
      abandon(active, token);
      message(text, true);
    };
    const schedule = (delay = 3_000) => {
      clearTimeout(timer);
      if (valid() && foreground.current) timer = setTimeout(() => void poll(), delay);
    };
    async function poll() {
      if (!valid() || checking || !foreground.current) return;
      if (Date.now() >= active.deadline) { finish('This Spotify import expired. Start a new import.'); return; }
      if (saving.current) { schedule(); return; }
      checking = true;
      let delay = 3_000;
      try {
        const result = await mobileJson(root + 'result', { flowId: active.id }, { token, signal: controller.signal }) as {
          status?: unknown; artists?: unknown; reason?: unknown;
        };
        if (!valid() || !foreground.current || saving.current) return;
        if (result.status === 'ready') {
          const artists = parseSpotifyArtists(result.artists);
          if (!artists) { finish('Spotify returned an invalid artist list. Try again.'); return; }
          if (active.artists === undefined) updateFlow({ ...active, artists });
          delay = 15_000;
        } else if (result.status === 'failed') finish(failure(result.reason));
        else if (result.status !== 'pending') finish('Spotify returned an invalid import result. Try again.');
        else if (active.artists !== undefined) finish('This Spotify import is no longer available.');
      } catch (failure) {
        if (!valid() || saving.current) return;
        if (active.artists !== undefined) { finish('This Spotify import could not be verified. Start a new import.'); return; }
        if (failure instanceof MobileHttpError && [401, 404].includes(failure.status)) {
          finish('This Spotify import is no longer available. Start a new import.'); return;
        }
        if (failure instanceof MobileHttpError && failure.status === 429) delay = 60_000;
      } finally { checking = false; schedule(delay); }
    }
    const resume = () => { if (foreground.current) schedule(0); };
    const stopNative = listenForNativeAppState(resumed => { if (resumed) resume(); });
    document.addEventListener('visibilitychange', resume);
    schedule(0);
    return () => { controller.abort(); clearTimeout(timer); stopNative(); document.removeEventListener('visibilitychange', resume); };
  }, [flow, token]);

  async function begin(forceBrowser = false) {
    if (availability !== 'available' || !importEpoch || !keyRef.current || pending.current || busyRef.current || current.current) return;
    const native = Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('Browser');
    let popup: Window | null = null;
    if (!native && !Capacitor.isNativePlatform()) {
      try { popup = window.open('about:blank', '_blank'); if (popup) popup.opener = null; } catch { /* Continue link remains. */ }
    }
    const controller = new AbortController();
    action.current = controller;
    setActionBusy(true);
    setDisconnectConfirmed(false);
    message('');
    const valid = () => !controller.signal.aborted && tokenRef.current === token && !pending.current;
    try {
      const appFirst = !forceBrowser && nativeAllowed && Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('TPVSpotifyArtists') &&
        await nativeSpotify.status().then(result => result?.supported === true, () => false);
      if (!valid()) return;
      const started = fromStart(await mobileJson(root + 'start', { kind: appFirst ? 'native' : 'browser', importEpoch }, { token, signal: controller.signal }),
        appFirst ? 'native' : 'browser');
      if (!valid()) { popup?.close(); abandon(started, token); return; }
      updateFlow(started);
      if (appFirst) {
        let result: Awaited<ReturnType<typeof nativeSpotify.authorize>>;
        try { result = await nativeSpotify.authorize({ operationId: started.id, accountToken: token }); }
        catch { result = { status: 'failed' }; }
        const latest = current.current as Flow | null;
        if (!valid() || latest?.id !== started.id) return;
        if (result.status !== 'ready' && result.status !== 'pending' && !latest.artists) {
          updateFlow(null);
          abandon(started, token);
          setBrowserAlternative(true);
          message(failure(Date.now() >= started.deadline ? 'expired' : result.reason), true);
        }
      } else if (native) {
        try { await browser.open({ url: started.authorizationUrl! }); } catch { /* Continue link remains. */ }
      } else if (popup && !popup.closed) popup.location.replace(started.authorizationUrl!);
    } catch (failure) {
      popup?.close();
      if (valid()) {
        if (failure instanceof MobileHttpError && (failure.status === 404 || failure.code === 'SPOTIFY_UNAVAILABLE')) setAvailability('disabled');
        if (failure instanceof MobileHttpError && failure.status === 409) void refresh();
        message('Could not start the Spotify import. Please try again.', true);
      }
    } finally { if (valid()) setActionBusy(false); }
  }

  async function saveImport() {
    const active = current.current;
    if (availability !== 'available' || !active?.artists || busyRef.current || pending.current) return;
    const controller = new AbortController();
    action.current = controller;
    saving.current = true;
    setActionBusy(true);
    message('');
    try {
      const list = parseSpotifySavedList(await mobileJson(root + 'save', { flowId: active.id }, { token, signal: controller.signal }));
      if (controller.signal.aborted || tokenRef.current !== token || current.current?.id !== active.id || pending.current) return;
      if (!list || list.expiresAt <= Date.now()) throw new Error('Missing Spotify save confirmation.');
      statusRequest.current?.abort();
      statusRequest.current = null;
      updateFlow(null);
      setRemovalExpiresAt(list.expiresAt);
      setSaved(foreground.current ? list : null);
      message('Your private Spotify list is saved temporarily to your account.');
    } catch {
      if (!controller.signal.aborted && tokenRef.current === token && current.current?.id === active.id)
        message('Could not confirm the Spotify save. Retry or start a new import.', true);
    } finally {
      if (!controller.signal.aborted && tokenRef.current === token) {
        saving.current = false;
        setActionBusy(false);
      }
    }
  }

  function list(items: readonly SpotifyArtist[]) {
    return items.length ? <ul className="spotify-artist-list">{items.map(artist => <li key={artist.id}>
      <a href={'https://open.spotify.com/artist/' + artist.id} target="_blank" rel="noopener noreferrer">{artist.name}</a></li>)}</ul>
      : <p className="mobile-quiet">No top artists returned.</p>;
  }

  // React effects may run after paint. A changed session must never display the
  // previous account's transient list while its own status request is pending.
  if (renderOwner !== token) return null;

  const removal = <>
    <div className="spotify-removal" role="group" aria-label="Spotify data removal">
      {disconnectPending && <p role={disconnecting ? 'status' : 'alert'}>Spotify data is hidden on this device. {disconnecting
        ? 'Waiting for account removal confirmation.'
        : 'Account removal is awaiting confirmation. Reconnect to retry.'}</p>}
      {disconnectConfirmed && <p role="status">Spotify data removed from your KaraBooth account.</p>}
      <button type="button" className={disconnectConfirmed ? 'singer-text-action' : 'singer-destructive-action'} disabled={disconnecting} onClick={() => void disconnect()}>
        {disconnectPending ? 'Retry Spotify Data Removal' : disconnectConfirmed ? 'Repeat Data Removal' : 'Disconnect Spotify and Remove Data'}</button>
    </div>
    <p className="mobile-quiet">To revoke permission at Spotify, open Manage Spotify App Access and remove KaraBooth there.</p>
    <a href="https://www.spotify.com/account/apps/" target="_blank" rel="noopener noreferrer">Manage Spotify App Access</a>
  </>;

  // Only advertise the integration after an affirmative, valid capability
  // response. Retain account-scoped data removal for existing or uncertain
  // imports even when authorization is no longer available.
  if (availability !== 'available') {
    if (!disconnectPending && !disconnectConfirmed && !(removalExpiresAt && removalExpiresAt > Date.now())) return null;
    return <section className="spotify-artists-card" aria-labelledby="spotify-artists-heading">
      <h3 id="spotify-artists-heading">Spotify data removal</h3>
      {removal}
    </section>;
  }

  return <section className="spotify-artists-card" aria-labelledby="spotify-artists-heading">
    <div className="spotify-attribution"><img src={spotifyMark} alt="Spotify" /></div>
    <h3 id="spotify-artists-heading">Spotify top artists</h3>
    <p className="mobile-quiet">Authorize Spotify to import your top artists from the last six months. Your private list expires within four days or when our service restarts. Authorize again to refresh it.</p>
    {!flow && !disconnectPending && saved && <>{list(saved.artists)}<p className="mobile-quiet">Expires by {new Date(saved.expiresAt).toLocaleString()}.</p></>}
    {!intentKey && !disconnectPending && <p role="status" className="mobile-quiet">Verifying your account before opening Spotify imports.</p>}
    {!!intentKey && !disconnectPending && !flow && <button type="button" className="singer-primary-action" disabled={busy} onClick={() => void begin()}>
      {saved ? 'Refresh from Spotify' : 'Import from Spotify'}</button>}
    {!!intentKey && !disconnectPending && !flow && browserAlternative &&
      <button type="button" className="singer-secondary-action" disabled={busy} onClick={() => void begin(true)}>Use Browser Instead</button>}
    {!!flow && flow.artists === undefined && <>
      <p role="status">Authorize on Spotify, then return to KaraBooth to finish.</p>
      {flow.authorizationUrl && <a className="singer-secondary-action spotify-auth-link" href={flow.authorizationUrl} target="_blank" rel="noopener noreferrer"
        onClick={event => {
          if (Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('Browser')) {
            event.preventDefault();
            void browser.open({ url: flow.authorizationUrl! }).catch(() => message('Could not open Spotify. Try again.', true));
          }
        }}>Continue to Spotify</a>}
      <button type="button" className="singer-text-action" onClick={cancel}>Cancel import</button>
    </>}
    {!!flow && flow.artists !== undefined && <>
      <p role="status">Review your imported list before saving it. The list expires within four days.</p>
      {list(flow.artists)}
      <button type="button" className="singer-primary-action" disabled={busy} onClick={() => void saveImport()}>Save private Spotify list</button>
      <button type="button" className="singer-text-action" disabled={busy} onClick={cancel}>Cancel import</button>
    </>}
    {note && <p role={error ? 'alert' : 'status'}>{note}</p>}
    {removal}
  </section>;
}
