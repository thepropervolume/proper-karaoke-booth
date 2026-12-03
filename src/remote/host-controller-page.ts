import type { HostControllerAction, HostControllerShow } from '../domain/remote-host-controller';
import './host-controller-page.css';

const login = document.querySelector<HTMLFormElement>('#sign-in')!;
const workspace = document.querySelector<HTMLDivElement>('#show')!;
const notice = document.querySelector<HTMLParagraphElement>('#notice')!;
const current = document.querySelector<HTMLParagraphElement>('#current')!;
const pending = document.querySelector<HTMLUListElement>('#pending')!;
const upcoming = document.querySelector<HTMLOListElement>('#upcoming')!;
const play = document.querySelector<HTMLButtonElement>('#play-pause')!;
const stop = document.querySelector<HTMLButtonElement>('#stop')!;
const skip = document.querySelector<HTMLButtonElement>('#skip')!;
const close = document.querySelector<HTMLButtonElement>('#sign-out')!;
let token = '';
let snapshot: HostControllerShow | null = null;
let epoch = 0;
let busy = false;
let polling = false;
let disconnected = false;

class ControllerError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

async function call<T>(operation: string, body: object = {}): Promise<T> {
  const response = await fetch('/api/host/' + operation, { method: 'POST', cache: 'no-store', credentials: 'omit',
    mode: 'same-origin', redirect: 'error', referrerPolicy: 'strict-origin',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    signal: AbortSignal.timeout(12_000), body: JSON.stringify(body) });
  const result = await response.json();
  if (!response.ok) throw new ControllerError(response.status, typeof result.error === 'string' ? result.error : 'Controller unavailable.');
  return result as T;
}

function signedOut(message: string) {
  ++epoch;
  token = '';
  snapshot = null;
  disconnected = false;
  workspace.hidden = true;
  login.hidden = false;
  login.reset();
  notice.textContent = message;
}

function render(state: HostControllerShow) {
  const focused = document.activeElement instanceof HTMLButtonElement && pending.contains(document.activeElement)
    ? document.activeElement.dataset.requestControl : undefined;
  snapshot = state;
  const caption = (song: typeof state.upcoming[number]) =>
    [song.title, song.artist, song.singer ? 'Singer: ' + song.singer : ''].filter(Boolean).join(' · ');
  current.textContent = state.playback ? caption(state.playback) + (state.playback.status === 'paused' ? ' · Paused' : '') : 'No song is playing.';
  play.textContent = state.playback?.status === 'playing' ? 'Pause' : state.playback ? 'Resume' : 'Play Next';
  play.disabled = busy || !state.playback && !state.upcoming.length;
  stop.disabled = busy || !state.playback;
  skip.disabled = busy || !state.playback;
  const track = (text: string) => { const row = document.createElement('li'); row.textContent = text; return row; };
  upcoming.replaceChildren(...(state.upcoming.length ? state.upcoming.map(song => track(caption(song))) : [track('No songs queued.')]));
  pending.replaceChildren(...(state.pending.length ? state.pending.map(song => {
    const row = track(caption(song)), actions = document.createElement('div');
    actions.className = 'actions';
    for (const action of ['approve', 'decline'] as const) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = action === 'approve' ? 'Approve' : 'Decline';
      button.setAttribute('aria-label', button.textContent + ' ' + song.title);
      button.dataset.requestControl = song.id + ' ' + action;
      button.disabled = busy;
      button.addEventListener('click', () => { void send(action, song.id); });
      actions.append(button);
    }
    row.append(actions);
    return row;
  }) : [track('No requests awaiting approval.')]));
  if (focused) [...pending.querySelectorAll('button')].find(button => button.dataset.requestControl === focused)?.focus();
}

async function refresh(clearNotice = true) {
  if (!token || polling) return;
  const run = epoch;
  polling = true;
  try {
    const state = await call<HostControllerShow>('status');
    if (run !== epoch) return;
    if (clearNotice || disconnected) notice.textContent = '';
    disconnected = false;
    if (!snapshot || snapshot.revision !== state.revision || snapshot.showId !== state.showId || snapshot.epoch !== state.epoch) render(state);
  } catch (error) {
    if (run !== epoch) return;
    if (error instanceof ControllerError && error.status === 401) signedOut('Your controller session ended. Sign in again.');
    else {
      disconnected = true;
      snapshot = null;
      for (const button of workspace.querySelectorAll<HTMLButtonElement>('button:not(#sign-out)')) button.disabled = true;
      notice.textContent = 'Connection lost. Waiting for KaraBooth…';
    }
  } finally { polling = false; }
}

async function send(action: HostControllerAction, requestId?: string) {
  if (!snapshot || busy) return;
  const { showId, epoch: showEpoch, revision } = snapshot;
  const run = epoch;
  busy = true;
  render(snapshot);
  try {
    const response = await call<{ result: 'applied' | 'preparing' | 'unavailable' }>('command',
      { action, showId, epoch: showEpoch, revision, ...(requestId ? { requestId } : {}) });
    if (run !== epoch) return;
    notice.textContent = response.result === 'applied' ? 'Updated.' :
      response.result === 'preparing' ? 'Preparing the song. Press Play again when it is ready.' :
        'Booth could not apply that action. Check the host and queue.';
  } catch (error) {
    if (run !== epoch) return;
    if (error instanceof ControllerError && error.status === 401) signedOut('Your controller session ended. Sign in again.');
    else notice.textContent = error instanceof ControllerError ? error.message : 'Could not confirm the action. Check the show before retrying.';
  } finally {
    busy = false;
    if (run === epoch && token) {
      snapshot = null;
      await refresh(false);
    }
  }
}

login.addEventListener('submit', async event => {
  event.preventDefault();
  const trigger = login.querySelector<HTMLButtonElement>('button')!;
  if (trigger.disabled) return;
  const values = new FormData(login);
  trigger.disabled = true;
  try {
    token = (await call<{ token: string }>('session', { username: values.get('username'), password: values.get('password') })).token;
    workspace.hidden = false;
    login.hidden = true;
    login.reset();
    await refresh();
  } catch (error) { notice.textContent = error instanceof ControllerError ? error.message : 'Could not reach KaraBooth.'; }
  finally { trigger.disabled = false; }
});
play.addEventListener('click', () => { void send('play-pause'); });
stop.addEventListener('click', () => { void send('stop'); });
skip.addEventListener('click', () => { if (window.confirm('Skip the current song?')) void send('skip'); });
close.addEventListener('click', () => {
  const pendingLogout = call('logout');
  signedOut('Signed out.');
  void pendingLogout.catch(() => {});
});
window.setInterval(() => { if (!busy && !document.hidden) void refresh(false); }, 3_000);
