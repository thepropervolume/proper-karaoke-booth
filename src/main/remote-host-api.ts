import { createHash, randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { HostControllerCommand, HostControllerShow } from '../domain/remote-host-controller';

type Result = 'applied' | 'unavailable' | 'preparing';
export type RemoteHostAuthority = {
  snapshot(): HostControllerShow;
  apply(command: HostControllerCommand, authorized: () => boolean): Promise<Result>;
};
const loginPath = '/api/host/session';
const sessionLifetime = 8 * 60 * 60 * 1000;
const idleLifetime = 15 * 60 * 1000;
const id = (value: unknown): value is string => typeof value === 'string' && /^[\w:-]{1,160}$/.test(value);
const sessionKey = (token: string) => createHash('sha256').update(token).digest('hex');
const object = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && !!value && !Array.isArray(value);

function commandFor(payload: Record<string, unknown>): HostControllerCommand | null {
  const { action, revision, showId, epoch, requestId } = payload;
  const moderation = action === 'approve' || action === 'decline';
  const fields = ['action', 'revision', 'showId', 'epoch', ...(moderation ? ['requestId'] : [])];
  if (Object.keys(payload).length !== fields.length || !fields.every(key => Object.hasOwn(payload, key)) ||
      (!moderation && action !== 'play-pause' && action !== 'stop' && action !== 'skip') ||
      !id(showId) || !id(epoch) || !Number.isSafeInteger(revision) || (revision as number) < 0 || moderation && !id(requestId)) return null;
  return payload as HostControllerCommand;
}

function respond(response: ServerResponse, status: number, payload: unknown): void {
  if (response.writableEnded || response.destroyed) return;
  const body = JSON.stringify(payload);
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'", 'X-Frame-Options': 'DENY',
  });
  response.end(body);
}

async function readBody(request: IncomingMessage): Promise<Record<string, unknown> | null> {
  const limit = 4096;
  const length = request.headers['content-length'];
  if (request.headers['transfer-encoding'] || !length || !/^\d{1,4}$/.test(length) ||
      Number(length) > limit || request.headers['content-type'] !== 'application/json') return null;
  const chunks: Buffer[] = [];
  let count = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    count += chunk.length;
    if (count > limit) return null;
    chunks.push(chunk);
  }
  const value: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  return object(value) ? value : null;
}

/** Owns only host-controller credentials. Singer and relay tokens have no role here. */
export function createRemoteHostApi(authority: RemoteHostAuthority,
  authenticate: (username: unknown, password: unknown) => Promise<boolean>, now = Date.now) {
  const sessions = new Map<string, { expires: number; idle: number }>();
  let active = false, epoch = 0, verifying = false, actionPending = false;
  const attempts: number[] = [];
  const clear = () => { epoch++; sessions.clear(); };
  const rotate = () => { clear(); attempts.length = 0; };
  const setActive = (value: boolean) => { active = value; rotate(); };

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const fail = (status: number, error: string) => { request.resume(); respond(response, status, { error }); };
    if (!active) return fail(503, 'Remote control is off.');
    const path = request.url;
    if (request.method !== 'POST' || ![loginPath, '/api/host/status', '/api/host/command', '/api/host/logout'].includes(path ?? ''))
      return fail(404, 'Unknown controller operation.');

    const token = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(request.headers.authorization ?? '')?.[1];
    const requestEpoch = epoch;
    const key = token ? sessionKey(token) : '';
    const session = sessions.get(key);
    const authorized = () => active && !!session && sessions.get(key) === session && now() < session.expires && now() < session.idle;
    if (path !== loginPath && !authorized()) return fail(401, 'Sign in to continue.');

    let value: Record<string, unknown> | null;
    try { value = await readBody(request); } catch { return fail(400, 'Invalid controller request.'); }
    if (!value) return fail(400, 'Invalid controller request.');
    if (requestEpoch !== epoch || !active) return fail(401, 'Sign in to continue.');

    if (path === loginPath) {
      if (!active || !!request.headers.authorization || Object.keys(value).length !== 2 ||
          !Object.hasOwn(value, 'username') || !Object.hasOwn(value, 'password')) return fail(400, 'Invalid sign-in request.');
      const at = now(), sessionEpoch = epoch;
      while (attempts[0] !== undefined && at - attempts[0] >= 60_000) attempts.shift();
      if (verifying || attempts.length >= 10) return fail(429, 'Too many attempts. Try again in a minute.');
      attempts.push(at);
      verifying = true;
      let accepted = false;
      try { accepted = await authenticate(value.username, value.password); } finally { verifying = false; }
      if (!accepted || !active || sessionEpoch !== epoch) return fail(401, 'Username or password did not match.');
      for (const [sessionId, item] of sessions) if (at >= item.expires || at >= item.idle) sessions.delete(sessionId);
      while (sessions.size >= 8) sessions.delete(sessions.keys().next().value!);
      const newToken = randomBytes(32).toString('base64url');
      sessions.set(sessionKey(newToken), { expires: at + sessionLifetime, idle: at + idleLifetime });
      respond(response, 200, { token: newToken });
      return;
    }
    if (!authorized() || !session) return fail(401, 'Sign in to continue.');
    session.idle = now() + idleLifetime;
    if (path === '/api/host/command') {
      const command = commandFor(value);
      if (!command) return fail(400, 'Invalid controller command.');
      const { showId, epoch, revision } = authority.snapshot();
      if (command.showId !== showId || command.epoch !== epoch || command.revision !== revision)
        return fail(409, 'The show changed. Review the current state and try again.');
      if (actionPending) return fail(409, 'A controller action is in progress.');
      actionPending = true;
      let result: Result;
      try { result = await authority.apply(command, authorized); } finally { actionPending = false; }
      if (!authorized()) return fail(401, 'Sign in to continue.');
      respond(response, 200, { result });
    } else if (Object.keys(value).length) return fail(400, 'Invalid controller request.');
    else if (path === '/api/host/logout') {
      sessions.delete(key);
      respond(response, 200, { ok: true });
    } else respond(response, 200, authority.snapshot());
  }
  return { handle, rotate, setActive };
}
