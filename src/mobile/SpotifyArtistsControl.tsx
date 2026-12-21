import { useEffect, useRef, useState } from 'react';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { SPOTIFY_FLOW_ID, parseSpotifyArtists, type SpotifyArtist } from '../domain/spotify-artists';
import { MobileHttpError, mobileJson } from './api';
import { listenForNativeAppState } from './native-room-invite';
import spotifyMark from '../../assets/branding/providers/spotify/Full_Logo_Black_RGB.svg?inline';
import './spotify-artists.css';

const browser = registerPlugin<{ open(options: { url: string }): Promise<void> }>('Browser');
const root = '/v1/mobile/account/spotify/';
const IMPORT_LIFETIME_MS = 10 * 60_000;
const POLL_MS = 3_000;
type Flow = { id: string; authorizationUrl: string; deadline: number; artists?: SpotifyArtist[] };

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
  return { id: result.flowId, authorizationUrl: url.href, deadline: Date.now() + IMPORT_LIFETIME_MS };
}

function failure(reason: unknown): string {
  if (reason === 'denied') return 'Spotify authorization was declined. You can try again when you’re ready.';
  if (reason === 'spotify-rate-limited') return 'Spotify needs a little time before the next import. Try again later.';
  if (reason === 'spotify-access-restricted') return 'Spotify hasn’t granted access to the requested artist list for this account. Try another eligible Spotify account.';
  return 'Spotify is unavailable. Please try again later.';
}

type Props = {
  token: string;
  artists: readonly SpotifyArtist[];
  onImport: (artists: SpotifyArtist[]) => Promise<void>;
  onRemove: () => Promise<void>;
};

/** Artists from Spotify stay separate from the singer's manually curated, shareable favorites. */
export function SpotifyArtistsControl({ token, artists, onImport, onRemove }: Props) {
  const [available, setAvailable] = useState<boolean | null>(null);
  const [flow, setFlow] = useState<Flow | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const current = useRef<string | null>(null);
  const action = useRef<AbortController | null>(null);
  const tokenRef = useRef(token);
  tokenRef.current = token;

  function message(text: string, failed = false) {
    setNote(text);
    setError(failed);
  }

  useEffect(() => {
    const controller = new AbortController();
    current.current = null;
    setFlow(null);
    setAvailable(null);
    setBusy(false);
    setNote('');
    void mobileJson(root + 'status', undefined, { token, signal: controller.signal }).then(response => {
      if (!controller.signal.aborted) setAvailable((response as { enabled?: unknown } | null)?.enabled === true);
    }).catch(() => {
      if (!controller.signal.aborted) setAvailable(false);
    });
    return () => {
      controller.abort();
      action.current?.abort();
      const id = current.current;
      current.current = null;
      if (id) void mobileJson(root + 'cancel', { flowId: id }, { token }).catch(() => {});
    };
  }, [token, attempt]);

  useEffect(() => {
    if (!flow || flow.artists !== undefined) return;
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
    current.current = null;
    action.current?.abort();
    setFlow(null);
    setBusy(false);
    message('');
    if (id) void mobileJson(root + 'cancel', { flowId: id }, { token }).catch(() => {});
  }

  async function begin() {
    if (!available || busy || flow) return;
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
      const started = fromStart(await mobileJson(root + 'start', {}, { token, signal: controller.signal }));
      if (!active()) {
        popup?.close();
        void mobileJson(root + 'cancel', { flowId: started.id }, { token }).catch(() => {});
        return;
      }
      current.current = started.id;
      setFlow(started);
      if (native) {
        try { await browser.open({ url: started.authorizationUrl }); }
        catch { /* Keep the link available for retry. */ }
      } else if (popup && !popup.closed) {
        popup.location.replace(started.authorizationUrl);
      }
    } catch {
      popup?.close();
      if (active()) message('Could not start the Spotify import. Please try again.', true);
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
      void mobileJson(root + 'cancel', { flowId: id }, { token }).catch(() => {});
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
    {available === null && <p role="status" className="mobile-quiet">Checking Spotify availability…</p>}
    {available === false && <p className="mobile-quiet">Spotify import is currently unavailable.{' '}
      <button type="button" className="singer-text-action" onClick={() => setAttempt(value => value + 1)}>Retry</button></p>}
    {!!available && !flow && <button type="button" className="singer-primary-action" disabled={busy} onClick={() => void begin()}>
      {artists.length ? 'Refresh from Spotify' : 'Import from Spotify'}</button>}
    {!!flow && flow.artists === undefined && <>
      <p role="status">Authorize on Spotify, then return to KaraBooth to finish.</p>
      <a className="singer-secondary-action spotify-auth-link" href={flow.authorizationUrl} target="_blank" rel="noopener noreferrer"
        onClick={event => {
          if (Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('Browser')) {
            event.preventDefault();
            void browser.open({ url: flow.authorizationUrl }).catch(() => message('Could not open Spotify. Try again.', true));
          }
        }}>Continue to Spotify</a>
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
