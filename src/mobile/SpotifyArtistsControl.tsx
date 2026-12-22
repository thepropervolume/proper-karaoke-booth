import { useEffect, useRef, useState } from 'react';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { SPOTIFY_FLOW_ID, parseSpotifyArtists, type SpotifyArtist } from '../domain/spotify-artists';
import { MobileHttpError, mobileJson } from './api';
import { listenForNativeAppState } from './native-room-invite';
import spotifyMark from '../../assets/branding/providers/spotify/Full_Logo_Black_RGB.svg?inline';
import './spotify-artists.css';

const browser = registerPlugin<{ open(options: { url: string }): Promise<void> }>('Browser');
const nativeSpotify = registerPlugin<{
  status(): Promise<{ supported: boolean }>;
  authorize(options: { operationId: string }): Promise<{ status: string; artists?: unknown; reason?: unknown }>;
  cancel(options: { operationId: string }): Promise<void>;
}>('TPVSpotifyArtists');
const root = '/v1/mobile/account/spotify/';
const IMPORT_LIFETIME_MS = 10 * 60_000;
const POLL_MS = 3_000;
type Flow = { id: string; kind: 'browser' | 'native'; authorizationUrl?: string; deadline: number; artists?: SpotifyArtist[] };

function fromStart(value: unknown): Flow {
  const result = value as { flowId?: unknown; authorizationUrl?: unknown } | null;
  if (!result || typeof result.flowId !== 'string' || !SPOTIFY_FLOW_ID.test(result.flowId) ||
      typeof result.authorizationUrl !== 'string' || result.authorizationUrl.length > 2048)
    throw new Error('Invalid Spotify import response.');
  const url = new URL(result.authorizationUrl);
  if (url.origin !== 'https://accounts.spotify.com' || url.pathname !== '/authorize' || url.username ||
      url.password || url.hash || url.searchParams.get('scope') !== 'user-top-read' ||
      url.searchParams.get('response_type') !== 'code' || url.searchParams.get('code_challenge_method') !== 'S256')
    throw new Error('Invalid Spotify authorization address.');
  return { id: result.flowId, kind: 'browser', authorizationUrl: url.href, deadline: Date.now() + IMPORT_LIFETIME_MS };
}

function failure(reason: unknown): string {
  if (reason === 'denied') return 'Spotify authorization was declined. You can try again when you’re ready.';
  if (reason === 'spotify-rate-limited') return 'Spotify needs a little time before the next import. Try again later.';
  if (reason === 'spotify-access-restricted') return 'Spotify hasn’t granted KaraBooth access to this artist list yet.';
  if (reason === 'expired') return 'This Spotify import expired. Start a new import.';
  return 'Spotify is unavailable. Please try again later.';
}

type Props = {
  token: string;
  artists: readonly SpotifyArtist[];
  syncReady: boolean;
  onImport: (artists: SpotifyArtist[]) => Promise<void>;
  onRemove: () => Promise<void>;
};

/** Artists from Spotify stay separate from the singer's manually curated, shareable favorites. */
export function SpotifyArtistsControl({ token, artists, syncReady, onImport, onRemove }: Props) {
  const [availability, setAvailability] = useState<'checking' | 'available' | 'disabled' | 'offline'>('checking');
  const [flow, setFlow] = useState<Flow | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [nativeAllowed, setNativeAllowed] = useState(false);
  const [browserAlternative, setBrowserAlternative] = useState(false);
  const current = useRef<string | null>(null);
  const nativeCurrent = useRef<string | null>(null);
  const action = useRef<AbortController | null>(null);
  const tokenRef = useRef(token);
  tokenRef.current = token;
  const busyRef = useRef(busy);
  busyRef.current = busy;

  function message(text: string, failed = false) {
    setNote(text);
    setError(failed);
  }

  function abandon(id: string | null, ownerToken: string) {
    if (!id) return;
    if (nativeCurrent.current === id) {
      nativeCurrent.current = null;
      void nativeSpotify.cancel({ operationId: id }).catch(() => {});
    } else void mobileJson(root + 'cancel', { flowId: id }, { token: ownerToken }).catch(() => {});
  }

  useEffect(() => {
    const controller = new AbortController();
    current.current = null;
    setFlow(null);
    setAvailability('checking');
    setNativeAllowed(false);
    setBrowserAlternative(false);
    setBusy(false);
    setNote('');
    void mobileJson(root + 'status', undefined, { token, signal: controller.signal }).then(response => {
      const status = response as { enabled?: unknown; nativeAuth?: unknown } | null;
      if (!controller.signal.aborted) {
        setAvailability(status?.enabled === true ? 'available' : status?.enabled === false ? 'disabled' : 'offline');
        setNativeAllowed(status?.enabled === true && status.nativeAuth === true);
      }
    }).catch(error => {
      if (!controller.signal.aborted) setAvailability(error instanceof MobileHttpError &&
        ([404, 501].includes(error.status) || error.code === 'SPOTIFY_UNAVAILABLE') ? 'disabled' : 'offline');
    });
    return () => {
      controller.abort();
      action.current?.abort();
      const id = current.current;
      current.current = null;
      abandon(id, token);
    };
  }, [token, attempt]);

  useEffect(() => {
    if (availability !== 'offline' && availability !== 'disabled' || flow || busy) return;
    const refresh = () => {
      if (!document.hidden && !current.current && !busyRef.current) setAttempt(value => value + 1);
    };
    let wasActive: boolean | undefined;
    const native = listenForNativeAppState(active => {
      const resumed = wasActive === false && active;
      wasActive = active;
      if (resumed) refresh();
    });
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('online', refresh);
    return () => { native(); document.removeEventListener('visibilitychange', refresh); window.removeEventListener('online', refresh); };
  }, [availability, flow, busy]);

  useEffect(() => {
    if (!flow || flow.kind !== 'browser' || flow.artists !== undefined) return;
    const pending = flow;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let checking = false, visible = !document.hidden, nativeActive = true;
    const active = () => !controller.signal.aborted && current.current === pending.id && tokenRef.current === token;
    function schedule(delay = POLL_MS) {
      clearTimeout(timer);
      if (active() && visible && nativeActive) timer = setTimeout(() => { void poll(); }, delay);
    }
    function finish(text: string) {
      if (!active()) return;
      current.current = null;
      setFlow(null);
      message(text, true);
    }
    async function poll() {
      if (!active() || checking || !visible || !nativeActive) return;
      if (Date.now() >= pending.deadline) { finish('This Spotify import expired. Start a new import.'); return; }
      checking = true;
      let delay = POLL_MS;
      try {
        const response = await mobileJson(root + 'result', { flowId: pending.id }, { token, signal: controller.signal }) as {
          status?: unknown; artists?: unknown; reason?: unknown;
        };
        if (!active()) return;
        if (response.status === 'ready') {
          const imported = parseSpotifyArtists(response.artists);
          if (!imported) { finish('Spotify returned an invalid artist list. Try again.'); return; }
          setFlow({ ...pending, artists: imported });
          message('');
          return;
        }
        if (response.status === 'failed') { finish(failure(response.reason)); return; }
        if (response.status !== 'pending') { finish('Spotify returned an invalid import result. Try again.'); return; }
      } catch (failure) {
        if (!active()) return;
        if (failure instanceof MobileHttpError && (failure.status === 401 || failure.status === 404)) {
          finish('This Spotify import expired. Start a new import.'); return;
        }
        if (failure instanceof MobileHttpError && failure.status === 429) delay = 60_000;
      } finally {
        checking = false;
        schedule(delay);
      }
    }
    const visibility = () => { visible = !document.hidden; schedule(0); };
    document.addEventListener('visibilitychange', visibility);
    const stopNative = listenForNativeAppState(value => { nativeActive = value; schedule(0); });
    schedule(0);
    return () => {
      controller.abort();
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', visibility);
      stopNative();
    };
  }, [flow, token]);

  function cancel() {
    const id = current.current;
    if (id && nativeCurrent.current === id) setBrowserAlternative(true);
    current.current = null;
    action.current?.abort();
    setFlow(null);
    setBusy(false);
    message('');
    abandon(id, token);
  }

  async function begin(forceBrowser = false) {
    if (availability !== 'available' || !syncReady || busy || flow) return;
    const native = Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('Browser');
    let popup: Window | null = null;
    if (!native && !Capacitor.isNativePlatform()) {
      try {
        popup = window.open('about:blank', '_blank');
        if (popup) popup.opener = null;
      } catch { /* An explicit authorization link remains available. */ }
    }
    const controller = new AbortController();
    action.current = controller;
    setBusy(true);
    message('');
    function active() { return !controller.signal.aborted && tokenRef.current === token; }
    try {
      if (!forceBrowser && nativeAllowed && Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('TPVSpotifyArtists')) {
        const supported = await nativeSpotify.status().then(result => result.supported === true, () => false);
        if (!active()) return;
        if (supported) {
          const id = crypto.randomUUID();
          current.current = id;
          nativeCurrent.current = id;
          const pending: Flow = { kind: 'native', id, deadline: Date.now() + IMPORT_LIFETIME_MS };
          setFlow(pending);
          let result: Awaited<ReturnType<typeof nativeSpotify.authorize>>;
          try { result = await nativeSpotify.authorize({ operationId: id }); }
          catch { result = { status: 'failed' }; }
          if (!active() || current.current !== id) return;
          if (result.status === 'ready' && Date.now() < pending.deadline) {
            const imported = parseSpotifyArtists(result.artists);
            const status = await mobileJson(root + 'status', undefined, { token, signal: controller.signal })
              .catch(() => null) as { enabled?: unknown; nativeAuth?: unknown } | null;
            if (!active() || current.current !== id) return;
            if (imported && status?.enabled === true && status.nativeAuth === true) {
              setFlow({ ...pending, artists: imported });
              return;
            }
          }
          current.current = null;
          abandon(id, token);
          setFlow(null);
          setBrowserAlternative(true);
          message(failure(Date.now() >= pending.deadline ? 'expired' : result.reason), true);
          return;
        }
      }
      const started = fromStart(await mobileJson(root + 'start', {}, { token, signal: controller.signal }));
      if (!active()) {
        popup?.close();
        void mobileJson(root + 'cancel', { flowId: started.id }, { token }).catch(() => {});
        return;
      }
      current.current = started.id;
      setFlow(started);
      if (native) {
        try { await browser.open({ url: started.authorizationUrl! }); }
        catch { /* Keep the link available for retry. */ }
      } else if (popup && !popup.closed) {
        popup.location.replace(started.authorizationUrl!);
      }
    } catch (failure) {
      popup?.close();
      if (active()) {
        if (failure instanceof MobileHttpError && (failure.code === 'SPOTIFY_UNAVAILABLE' || failure.status === 404)) {
          setAvailability('disabled');
          message('Spotify connection is currently unavailable.', true);
        } else message('Could not start the Spotify import. Please try again.', true);
      }
    } finally { if (active()) setBusy(false); }
  }

  async function saveImport() {
    if (!flow?.artists || busy || current.current !== flow.id) return;
    const id = flow.id;
    setBusy(true);
    message('');
    try {
      await onImport(flow.artists);
      if (tokenRef.current !== token || current.current !== id) return;
      current.current = null;
      setFlow(null);
      message('Imported Spotify artists saved privately to your Songbook.');
      abandon(id, token);
    } catch {
      if (tokenRef.current === token && current.current === id) message('Could not save imported artists. Try again.', true);
    } finally { if (tokenRef.current === token) setBusy(false); }
  }

  async function remove() {
    if (busy || !artists.length) return;
    cancel();
    setBusy(true);
    try {
      await onRemove();
      if (tokenRef.current === token) message('Imported Spotify artists removed.');
    } catch {
      if (tokenRef.current === token) message('Could not remove imported artists. Try again.', true);
    } finally { if (tokenRef.current === token) setBusy(false); }
  }

  function list(items: readonly SpotifyArtist[]) {
    return items.length ? <ul className="spotify-artist-list">
      {items.map(artist => <li key={artist.id}><a href={'https://open.spotify.com/artist/' + artist.id}
        target="_blank" rel="noopener noreferrer">{artist.name}</a></li>)}
    </ul> : <p className="mobile-quiet">No top artists returned.</p>;
  }

  return <section className="spotify-artists-card" aria-labelledby="spotify-artists-heading">
    <div className="spotify-attribution"><img src={spotifyMark} alt="Spotify" /></div>
    <h3 id="spotify-artists-heading">Spotify top artists</h3>
    <p className="mobile-quiet">Import your Spotify top artists from approximately the last six months. Your imported list is private.
      We request only your top artists when you start an import, and you can remove the list at any time.</p>
    {!flow && artists.length > 0 && list(artists)}
    {availability === 'checking' && <p role="status" className="mobile-quiet">Checking Spotify availability…</p>}
    {availability === 'disabled' && <p role="status" className="mobile-quiet">Spotify connection is currently unavailable. When access is enabled, you can authorize directly with your existing Spotify account.</p>}
    {availability === 'offline' && <><p role="status" className="mobile-quiet">Couldn’t check the Spotify connection.</p>
      <button type="button" className="singer-secondary-action" onClick={() => setAttempt(value => value + 1)}>Retry Connection</button></>}
    {availability === 'available' && !syncReady && !flow && <p role="status" className="mobile-quiet">Wait for account sync to connect before importing your Spotify artists.</p>}
    {availability === 'available' && syncReady && !flow && <button type="button" className="singer-primary-action" disabled={busy} onClick={() => void begin()}>
      {artists.length ? 'Refresh from Spotify' : 'Import from Spotify'}</button>}
    {availability === 'available' && syncReady && !flow && browserAlternative &&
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
      <p role="status">Review your imported list before saving it.</p>
      {list(flow.artists)}
      <button type="button" className="singer-primary-action" disabled={busy} onClick={() => void saveImport()}>Save private Spotify list</button>
      <button type="button" className="singer-text-action" disabled={busy} onClick={cancel}>Cancel import</button>
    </>}
    {!flow && artists.length > 0 && <button type="button" className="singer-destructive-action" disabled={busy}
      onClick={() => void remove()}>Remove imported Spotify artists</button>}
    <a href="https://www.spotify.com/account/apps/" target="_blank" rel="noopener noreferrer">Manage Spotify app access</a>
    {note && <p role={error ? 'alert' : 'status'}>{note}</p>}
  </section>;
}
