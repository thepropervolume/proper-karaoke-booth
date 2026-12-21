import { createHash, randomBytes } from 'node:crypto';
import { SPOTIFY_CALLBACK_PATH, SPOTIFY_CLIENT_ID, SPOTIFY_FLOW_ID, SPOTIFY_SCOPE, parseSpotifyArtists, type SpotifyArtist } from '../domain/spotify-artists';

const TTL = 10 * 60_000;
const MAX_FLOWS = 500;
const CODE = /^[!-~]{1,1500}$/;

export type SpotifyImportErrorCode = 'denied' | 'spotify-unavailable' | 'spotify-rate-limited' | 'spotify-access-restricted';
export type SpotifyImportStatus = { status: 'pending' } | { status: 'ready'; artists: SpotifyArtist[] } |
  { status: 'failed'; reason: SpotifyImportErrorCode };
export type SpotifyImportProvider = (authorizationCode: string, verifier: string, signal?: AbortSignal) => Promise<SpotifyArtist[]>;

export class SpotifyImportError extends Error {
  constructor(readonly reason: SpotifyImportErrorCode) { super('Spotify artist import unavailable.'); }
}

type Flow = {
  flowId: string; owner: string; expires: number; state?: string; verifier?: string; code?: string;
  status: SpotifyImportStatus; timer?: NodeJS.Timeout; controller?: AbortController;
};
const mint = () => randomBytes(32).toString('base64url');
export const spotifyFlowBinding = (accountKey: string, bearer: string) =>
  createHash('sha256').update('tpv-spotify-import\0' + accountKey + '\0' + bearer).digest('hex');

export function spotifyRedirectUri(origin: string) {
  const url = new URL(origin);
  if (url.protocol !== 'https:' || url.origin !== origin || url.username || url.password || url.port)
    throw new Error('Invalid Spotify import configuration.');
  return origin + SPOTIFY_CALLBACK_PATH;
}

/** Short-lived user-directed imports; never retain a Spotify access or refresh token. */
export class SpotifyArtistImports {
  private readonly flows = new Map<string, Flow>();
  private readonly state = new Map<string, string>();
  private readonly owners = new Map<string, string>();
  private readonly redirectUri: string;

  constructor(private readonly clientId: string, publicOrigin: string, private readonly exchange: SpotifyImportProvider,
    private readonly now = Date.now) {
    if (!SPOTIFY_CLIENT_ID.test(clientId)) throw new Error('Invalid Spotify import configuration.');
    this.redirectUri = spotifyRedirectUri(publicOrigin);
  }

  private erase(flow: Flow): void {
    if (flow.timer) clearTimeout(flow.timer);
    flow.controller?.abort();
    this.flows.delete(flow.flowId);
    if (flow.state) this.state.delete(flow.state);
    if (this.owners.get(flow.owner) === flow.flowId) this.owners.delete(flow.owner);
    // Release in-memory authorization material even if a provider request is still returning.
    delete flow.state;
    delete flow.verifier;
    delete flow.code;
  }

  private get(flowId: string): Flow | undefined {
    const flow = this.flows.get(flowId);
    if (flow && flow.expires <= this.now()) {
      this.erase(flow);
      return undefined;
    }
    return flow;
  }

  start(owner: string) {
    for (const flow of this.flows.values()) if (flow.expires <= this.now()) this.erase(flow);
    const previous = this.owners.get(owner);
    if (previous) {
      const flow = this.flows.get(previous);
      if (flow) this.erase(flow);
    }
    if (this.flows.size >= MAX_FLOWS) return null;
    const flowId = mint(), state = mint(), verifier = mint();
    const flow: Flow = { flowId, owner, state, verifier, expires: this.now() + TTL, status: { status: 'pending' } };
    this.flows.set(flowId, flow);
    this.state.set(state, flowId);
    this.owners.set(owner, flowId);
    flow.timer = setTimeout(() => {
      if (this.flows.get(flowId) === flow) this.erase(flow);
    }, TTL);
    flow.timer.unref();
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

  async result(owner: string, flowId: string): Promise<SpotifyImportStatus | null> {
    const flow = this.get(flowId);
    if (!flow || flow.owner !== owner) return null;
    if (!flow.code || !flow.verifier) return flow.status;
    const code = flow.code, verifier = flow.verifier;
    const request = new AbortController();
    flow.controller = request;
    delete flow.code;
    delete flow.verifier; // Consume before the await; concurrent polls never redeem twice.
    let status: SpotifyImportStatus;
    try {
      const artists = parseSpotifyArtists(await this.exchange(code, verifier, request.signal));
      if (!artists) throw new Error('Invalid Spotify response.');
      status = { status: 'ready', artists };
    } catch (error) {
      status = { status: 'failed', reason: error instanceof SpotifyImportError ? error.reason : 'spotify-unavailable' };
    }
    delete flow.controller;
    if (this.get(flowId) !== flow) return null;
    flow.status = status;
    return status;
  }

  cancel(owner: string, flowId: string): boolean {
    const flow = this.get(flowId);
    if (!flow || flow.owner !== owner) return false;
    this.erase(flow);
    return true;
  }
}
