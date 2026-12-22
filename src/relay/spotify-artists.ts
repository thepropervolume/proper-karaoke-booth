import { createHash, randomBytes } from 'node:crypto';
import { SPOTIFY_ACCESS_TOKEN, SPOTIFY_CALLBACK_PATH, SPOTIFY_CLIENT_ID, SPOTIFY_FLOW_ID, SPOTIFY_SCOPE,
  SPOTIFY_IMPORT_LIFETIME_MS, SPOTIFY_LIST_LIFETIME_MS, parseSpotifyArtists, type SpotifyArtist, type SpotifySavedList } from '../domain/spotify-artists';

const MAX_FLOWS = 500;
const MAX_SAVED_LISTS = 5000;
const CODE = /^[!-~]{1,1500}$/;

export type SpotifyImportErrorCode = 'denied' | 'spotify-unavailable' | 'spotify-rate-limited' | 'spotify-access-restricted';
export type SpotifyImportStatus = { status: 'pending' } | { status: 'ready'; artists: SpotifyArtist[] } |
  { status: 'failed'; reason: SpotifyImportErrorCode };
export type SpotifyImportProvider = (authorizationCode: string, verifier: string, signal?: AbortSignal) => Promise<SpotifyArtist[]>;
export type SpotifyNativeProvider = (accessToken: string, signal?: AbortSignal) => Promise<SpotifyArtist[]>;

export class SpotifyImportError extends Error {
  constructor(readonly reason: SpotifyImportErrorCode) { super('Spotify artist import unavailable.'); }
}

type Flow = {
  flowId: string; account: string; owner: string; kind: 'browser' | 'native'; openedAt: number; expires: number;
  state?: string; verifier?: string; code?: string; nativeConsumed?: boolean;
  status: SpotifyImportStatus; timer?: NodeJS.Timeout; controller?: AbortController;
};
type Saved = SpotifySavedList & { flowId: string; owner: string; timer: NodeJS.Timeout };
const mint = () => randomBytes(32).toString('base64url');
export const spotifyFlowBinding = (accountKey: string, bearer: string) =>
  createHash('sha256').update('tpv-spotify-import\0' + accountKey + '\0' + bearer).digest('hex');

export function spotifyRedirectUri(origin: string) {
  const url = new URL(origin);
  if (url.protocol !== 'https:' || url.origin !== origin || url.username || url.password || url.port)
    throw new Error('Invalid Spotify import configuration.');
  return origin + SPOTIFY_CALLBACK_PATH;
}

/** Bounded volatile account data only. A process restart discards all lists and receipts. */
export class SpotifyArtistImports {
  private readonly flows = new Map<string, Flow>();
  private readonly state = new Map<string, string>();
  private readonly accounts = new Map<string, string>();
  private readonly lists = new Map<string, Saved>();
  private readonly epochs = new Map<string, { value: string; expiresAt: number }>();
  private readonly redirectUri: string;

  constructor(private readonly clientId: string, publicOrigin: string, private readonly exchange: SpotifyImportProvider,
    private readonly now = Date.now, private readonly nativeExchange?: SpotifyNativeProvider) {
    if (!SPOTIFY_CLIENT_ID.test(clientId)) throw new Error('Invalid Spotify import configuration.');
    this.redirectUri = spotifyRedirectUri(publicOrigin);
  }

  get nativeAvailable(): boolean { return !!this.nativeExchange; }

  /** An authenticated UI may start only in the account epoch it observed.
   * Disconnect invalidates every earlier UI, even before authentication/body I/O completes. */
  epoch(account: string): string | null {
    const now = this.now();
    const current = this.epochs.get(account);
    if (current && current.expiresAt > now) {
      current.expiresAt = now + SPOTIFY_IMPORT_LIFETIME_MS;
      return current.value;
    }
    for (const [key, marker] of this.epochs) if (marker.expiresAt <= now) this.epochs.delete(key);
    if (this.epochs.size >= MAX_SAVED_LISTS) return null;
    const value = mint();
    this.epochs.set(account, { value, expiresAt: now + SPOTIFY_IMPORT_LIFETIME_MS });
    return value;
  }

  permitsStart(account: string, epoch: unknown): boolean {
    const marker = this.epochs.get(account);
    return !!marker && marker.expiresAt > this.now() && marker.value === epoch;
  }

  private erase(flow: Flow): void {
    if (flow.timer) clearTimeout(flow.timer);
    flow.controller?.abort();
    this.flows.delete(flow.flowId);
    if (flow.state) this.state.delete(flow.state);
    if (this.accounts.get(flow.account) === flow.flowId) this.accounts.delete(flow.account);
    // Release in-memory authorization material even if a provider request is still returning.
    delete flow.state;
    delete flow.verifier;
    delete flow.code;
    flow.status = { status: 'failed', reason: 'spotify-unavailable' };
  }

  private get(flowId: string): Flow | undefined {
    const flow = this.flows.get(flowId);
    if (flow && flow.expires <= this.now()) {
      this.erase(flow);
      return undefined;
    }
    return flow;
  }

  start(owner: string): { flowId: string; authorizationUrl: string; expiresAt: number } | null;
  start(owner: string, account: string, kind: 'browser' | 'native'): { flowId: string; authorizationUrl?: string; expiresAt: number } | null;
  start(owner: string, account = owner, kind: 'browser' | 'native' = 'browser') {
    if (kind === 'native' && !this.nativeExchange) return null;
    for (const flow of this.flows.values()) if (flow.expires <= this.now()) this.erase(flow);
    const previous = this.accounts.get(account);
    if (previous) {
      const flow = this.flows.get(previous);
      if (flow) this.erase(flow);
    }
    if (this.flows.size >= MAX_FLOWS) return null;
    const flowId = mint(), openedAt = this.now();
    const flow: Flow = { flowId, owner, account, kind, openedAt, expires: openedAt + SPOTIFY_IMPORT_LIFETIME_MS, status: { status: 'pending' } };
    this.flows.set(flowId, flow);
    this.accounts.set(account, flowId);
    flow.timer = setTimeout(() => {
      if (this.flows.get(flowId) === flow) this.erase(flow);
    }, SPOTIFY_IMPORT_LIFETIME_MS);
    flow.timer.unref();
    if (kind === 'native') return { flowId, expiresAt: flow.expires };
    const state = mint(), verifier = mint();
    flow.state = state;
    flow.verifier = verifier;
    this.state.set(state, flowId);
    const authorization = new URL('https://accounts.spotify.com/authorize');
    authorization.search = new URLSearchParams({
      response_type: 'code', client_id: this.clientId, scope: SPOTIFY_SCOPE, redirect_uri: this.redirectUri, state,
      code_challenge_method: 'S256', code_challenge: createHash('sha256').update(verifier).digest('base64url'), show_dialog: 'true',
    }).toString();
    return { flowId, authorizationUrl: authorization.href, expiresAt: flow.expires };
  }

  /** The public callback consumes state once and records a code for the bound account's next authenticated poll. */
  acceptCallback(query: URLSearchParams): boolean {
    const keys = [...query.keys()].sort().join(',');
    if (keys !== 'code,state' && keys !== 'error,state') return false;
    const state = query.get('state') ?? '';
    if (!SPOTIFY_FLOW_ID.test(state)) return false;
    const flowId = this.state.get(state);
    const flow = flowId ? this.get(flowId) : undefined;
    if (!flow || flow.state !== state) return false;
    const code = query.get('code'), error = query.get('error');
    if (keys === 'code,state' ? !code || !CODE.test(code) : !error || !/^[a-z_]{1,80}$/.test(error)) return false;
    this.state.delete(state);
    delete flow.state;
    if (error) {
      delete flow.verifier;
      flow.status = { status: 'failed', reason: 'denied' };
    } else {
      flow.code = code!;
    }
    return true;
  }

  async result(owner: string, flowId: string, account?: string): Promise<SpotifyImportStatus | null> {
    const flow = this.get(flowId);
    if (!flow) return this.peek(owner, flowId, account);
    if (flow.owner !== owner) return null;
    if (flow.kind === 'native' || !flow.code || !flow.verifier) return flow.status;
    const code = flow.code, verifier = flow.verifier;
    delete flow.code;
    delete flow.verifier; // Consume before the await; concurrent polls never redeem twice.
    return this.fetch(flow, signal => this.exchange(code, verifier, signal));
  }

  peek(owner: string, flowId: string, account?: string): SpotifyImportStatus | null {
    const flow = this.get(flowId);
    if (flow?.owner === owner) return flow.status;
    if (!flow && account) {
      const list = this.saved(account);
      if (list?.owner === owner && list.flowId === flowId) return { status: 'ready', artists: list.artists };
    }
    return null;
  }

  /** The installed SDK sends only its short-lived access token over native HTTPS;
   * relay/gateway never retain it or return it to JS. */
  async nativeResult(owner: string, flowId: string, token: string): Promise<SpotifyImportStatus | null> {
    const flow = this.get(flowId);
    if (!flow || flow.kind !== 'native' || flow.owner !== owner || !this.nativeExchange ||
        !SPOTIFY_ACCESS_TOKEN.test(token)) return null;
    if (flow.nativeConsumed) return flow.status;
    flow.nativeConsumed = true;
    return this.fetch(flow, signal => this.nativeExchange!(token, signal));
  }

  private async fetch(flow: Flow, read: (signal: AbortSignal) => Promise<SpotifyArtist[]>): Promise<SpotifyImportStatus | null> {
    const request = new AbortController();
    flow.controller = request;
    let status: SpotifyImportStatus;
    try {
      const artists = parseSpotifyArtists(await read(request.signal));
      if (!artists) throw new Error('Invalid Spotify response.');
      status = { status: 'ready', artists };
    } catch (error) {
      status = { status: 'failed', reason: error instanceof SpotifyImportError ? error.reason : 'spotify-unavailable' };
    }
    delete flow.controller;
    if (this.get(flow.flowId) !== flow) return null;
    flow.status = status;
    return status;
  }

  cancel(owner: string, flowId: string): boolean {
    const flow = this.get(flowId);
    if (!flow || flow.owner !== owner) return false;
    this.erase(flow);
    return true;
  }

  private dropList(account: string): void {
    const list = this.lists.get(account);
    if (list) clearTimeout(list.timer);
    this.lists.delete(account);
  }

  private saved(account: string): Saved | undefined {
    const list = this.lists.get(account);
    if (list && list.expiresAt <= this.now()) {
      this.dropList(account);
      return undefined;
    }
    return list;
  }

  list(account: string): SpotifySavedList | null {
    const list = this.saved(account);
    return list ? { artists: list.artists, expiresAt: list.expiresAt } : null;
  }

  save(account: string, owner: string, flowId: string): SpotifySavedList | null {
    // A lost save reply is recoverable, but disconnect or replacement clears its receipt.
    const previous = this.saved(account);
    if (previous?.flowId === flowId && previous.owner === owner) return this.list(account);
    const flow = this.get(flowId);
    if (!flow || flow.account !== account || flow.owner !== owner || flow.status.status !== 'ready') return null;
    const artists = flow.status.artists;
    // Bound wall-clock expiry and elapsed timer even if the host clock jumps.
    const expiresAt = Math.min(flow.openedAt + SPOTIFY_LIST_LIFETIME_MS,
      this.now() + SPOTIFY_LIST_LIFETIME_MS - SPOTIFY_IMPORT_LIFETIME_MS);
    if (expiresAt <= this.now()) return null;
    if (!previous && this.lists.size >= MAX_SAVED_LISTS) {
      for (const key of this.lists.keys()) this.saved(key);
      if (this.lists.size >= MAX_SAVED_LISTS) return null;
    }
    this.dropList(account);
    const timer = setTimeout(() => {
      if (this.lists.get(account)?.flowId === flowId) this.dropList(account);
    }, expiresAt - this.now());
    timer.unref();
    this.lists.set(account, { artists, expiresAt, flowId, owner, timer });
    this.erase(flow);
    return this.list(account);
  }

  /** Cancel all current authorization material before dropping the saved list.
   * Every later authorization must create a fresh, random flow ID. */
  disconnect(account: string): void {
    this.epochs.delete(account);
    const flowId = this.accounts.get(account);
    const flow = flowId && this.flows.get(flowId);
    if (flow) this.erase(flow);
    this.dropList(account);
  }

  cancelSession(account: string, owner: string): void {
    const flowId = this.accounts.get(account);
    if (flowId) this.cancel(owner, flowId);
  }
}
