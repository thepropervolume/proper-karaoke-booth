import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { DROPBOX_REDIRECTS, DROPBOX_SCOPES } from '../domain/dropbox-cloud';

// Dropbox's public client identifier for KaraBooth's browser PKCE flow.
export const DROPBOX_PUBLIC_APP_KEY = 'wlhblxgsbpfv0s4';

export const dropboxAppKey = (value: string | undefined) => {
  const key = value?.trim();
  return key && /^[A-Za-z0-9]{8,64}$/.test(key) ? key : undefined;
};

type DropboxApproval = { code: string; verifier: string; redirect: string };
const portBusy = Symbol('portBusy');

export async function authorizeDropbox(key: string, openBrowser: (url: string) => Promise<void>, signal: AbortSignal): Promise<DropboxApproval> {
  for (const redirect of DROPBOX_REDIRECTS) {
    try { return await authorizeOnLoopback(key, redirect, openBrowser, signal); }
    catch (error) { if (error !== portBusy) throw error; }
  }
  throw new Error('Both Dropbox sign-in ports are busy. Close the other sign-in window and try again.');
}

async function authorizeOnLoopback(key: string, redirectUri: string, openBrowser: (url: string) => Promise<void>, signal: AbortSignal) {
  const state = randomBytes(32).toString('base64url');
  const verifier = randomBytes(64).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const redirect = new URL(redirectUri);
  const authorization = new URL('https://www.dropbox.com/oauth2/authorize');
  authorization.search = new URLSearchParams({
    client_id: key, response_type: 'code', redirect_uri: redirectUri, state,
    code_challenge: challenge, code_challenge_method: 'S256', token_access_type: 'offline', scope: DROPBOX_SCOPES,
  }).toString();

  signal.throwIfAborted();
  return new Promise<DropboxApproval>((resolve, reject) => {
    const cancelled = () => finish(new Error('Dropbox sign-in ended. Try Connect Dropbox again.'));
    const server = createServer({ requestTimeout: 10_000, maxHeaderSize: 8192 }, (request, response) => {
      const target = request.url ?? '';
      if (request.method !== 'GET' || request.headers.host !== redirect.host || !target.startsWith('/') || target.startsWith('//')) {
        response.writeHead(404, { Connection: 'close' }).end();
        return;
      }
      const url = new URL(redirect.origin + target);
      if (url.pathname !== redirect.pathname ||
          url.searchParams.getAll('state').length !== 1 || url.searchParams.get('state') !== state) {
        response.writeHead(404, { Connection: 'close' }).end();
        return;
      }
      const code = url.searchParams.get('code');
      const approved = !url.searchParams.has('error') && url.searchParams.getAll('code').length === 1 &&
        code && /^[A-Za-z0-9._~-]{1,2048}$/.test(code);
      response.writeHead(approved ? 200 : 400, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
        Connection: 'close',
      }).end(approved ? 'Dropbox authorization received. Return to KaraBooth.' : 'Dropbox sign-in was cancelled. Return to KaraBooth.');
      if (approved && code) finish(undefined, { code, verifier, redirect: redirectUri });
      else finish(new Error('Dropbox sign-in was declined. Try Connect Dropbox again.'));
    });
    const finish = (error?: Error | typeof portBusy, result?: DropboxApproval) => {
      signal.removeEventListener('abort', cancelled);
      server.close();
      if (result) resolve(result);
      else reject(error);
    };
    signal.addEventListener('abort', cancelled, { once: true });
    server.once('error', (error: NodeJS.ErrnoException) => finish(
      error.code === 'EADDRINUSE' || error.code === 'EACCES' ? portBusy : new Error('KaraBooth could not open the Dropbox sign-in callback.')));
    server.listen(Number(redirect.port), '127.0.0.1', () => {
      if (signal.aborted) { cancelled(); return; }
      void openBrowser(authorization.toString()).catch(() => finish(new Error('Could not open the Dropbox sign-in page.')));
    });
  });
}
