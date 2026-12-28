/** Private operator entrypoint. No desktop listener, provider credentials or arbitrary proxy. */
import { lstatSync, readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { createPool, type Pool } from 'mysql2/promise';
import { createSingerStaticHandler } from '../src/main/remote-static';
import { MySqlRelayStore } from '../src/relay/mysql-store';
import { RelayBroker } from '../src/relay/broker';
import { startQueueRelayService, type RelayOwner } from '../src/relay/http';
import { MobileAccounts } from '../src/relay/mobile-accounts';
import { MySqlMobileAccountStore } from '../src/relay/mysql-mobile-accounts';
import { MySqlPublicProfileSafety } from '../src/relay/public-profile-safety';
import { createSiteAccountAuthority } from '../src/relay/site-account-proof';
import { relayAdminActivityConfig } from '../src/relay/admin-activity';
import { LocalShowPresence } from '../src/relay/local-presence';
import { SpotifyArtistImports } from '../src/relay/spotify-artists';
import { SPOTIFY_NATIVE_CLIENT_ID } from '../src/domain/spotify-artists';
import { spotifyGatewayNativeProvider, spotifyGatewayProvider } from '../src/relay/spotify-artists-gateway';
import { BackgroundAlerts } from '../src/relay/background-alerts';
import { gatewayPushProvider } from '../src/relay/background-push-provider';
import { MySqlBackgroundPushStore } from '../src/relay/mysql-background-alerts';
import { isPushPlatform, type PushPlatform } from '../src/domain/background-alerts';
import { isMainThread, workerData } from 'node:worker_threads';
import { configureIncidentReporter, runIncidentAggregateWorker } from '../src/relay/incident-reporting-worker';

const validPath = (value: string | undefined): value is string => !!value && isAbsolute(value) && !/[\x00-\x1f\x7f]/.test(value);
function privateValue(file: string | undefined): string {
  if (!validPath(file)) throw new Error('Invalid private account configuration.');
  const info = lstatSync(file);
  if (!info.isFile() || info.isSymbolicLink() || info.size < 1 || info.size > 4096 || (info.mode & 0o077) !== 0)
    throw new Error('Invalid private account configuration.');
  const value = readFileSync(file, 'utf8').replace(/\r?\n$/, '');
  if (!value || value.length > 1024) throw new Error('Invalid private account configuration.');
  return value;
}

function configureSiteAccountAuthority() {
  const { TPV_BOOTH_SITE_LOOKUP_TOKEN_FILE: lookupFile, TPV_BOOTH_SITE_ASSERTION_KEY_FILE: keyFile } = process.env;
  if (!lookupFile && !keyFile) return;
  const lookupToken = privateValue(lookupFile);
  async function askWebsite(path: '/lookup' | '/password', input: Record<string, string>) {
    const response = await fetch('http://127.0.0.1:8770' + path, { method: 'POST', redirect: 'error',
      signal: AbortSignal.timeout(4500), headers: { Authorization: 'Bearer ' + lookupToken, 'Content-Type': 'application/json' },
      body: JSON.stringify(input) });
    if (path === '/password' && (response.status === 401 || response.status === 429)) {
      await response.body?.cancel();
      return response.status === 429 ? 'rate-limited' : null;
    }
    const type = response.headers.get('content-type') ?? '';
    if (!response.ok || !/^application\/json(?:;|$)/i.test(type) || !response.body) throw new Error('Website account service is unavailable.');
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let length = 0;
    try {
      for (;;) {
        const part = await reader.read();
        if (part.done) break;
        length += part.value.length;
        if (length > 1024) throw new Error('Website account response is invalid.');
        chunks.push(part.value);
      }
    } finally {
      void reader.cancel().catch(() => {});
    }
    return JSON.parse(Buffer.concat(chunks, length).toString('utf8')) as unknown;
  }
  return createSiteAccountAuthority(lookupToken, privateValue(keyFile), async email => {
    const result = await askWebsite('/lookup', { email }) as { registered?: unknown } | null;
    if (typeof result?.registered !== 'boolean' || Object.keys(result).length !== 1) throw new Error('Website account lookup response is invalid.');
    return result.registered;
  }, (email, password) => askWebsite('/password', { email, password }));
}

async function configureAccounts(socketPath: string): Promise<{ pool: Pool; accounts: MobileAccounts } | undefined> {
  if (process.env.TPV_BOOTH_ACCOUNTS !== 'yes') return;
  let pool: Pool | undefined;
  try {
    const password = privateValue(process.env.TPV_BOOTH_ACCOUNTS_PASSWORD_FILE);
    const token = privateValue(process.env.TPV_BOOTH_ACCOUNT_MAIL_TOKEN_FILE);
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new Error('Invalid private mail configuration.');
    pool = createPool({ socketPath, database: 'tpv_booth_accounts', user: 'tpv_booth_runtime', password,
      charset: 'utf8mb4', connectionLimit: 4, waitForConnections: true, queueLimit: 32, multipleStatements: false, connectTimeout: 5000 });
    const store = new MySqlMobileAccountStore(pool);
    await store.check();
    const safety = process.env.TPV_PUBLIC_PROFILES === 'yes' && store.songbookEnabled ? new MySqlPublicProfileSafety(pool) : undefined;
    const publicProfiles = safety && await safety.check().catch(() => false) ? safety : undefined;
    if (safety && !publicProfiles) console.error('Public profile sharing disabled: safety schema not verified.');
    const site = configureSiteAccountAuthority();
    if (site) await store.checkSite();
    const accounts = new MobileAccounts(store, async (email, purpose, proof) => {
      const response = await fetch('http://127.0.0.1:8769/send', { method: 'POST', redirect: 'error',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, purpose, token: proof }), signal: AbortSignal.timeout(15000) });
      if (response.status !== 204) throw new Error('Account mail is unavailable.');
    }, Date.now, site, publicProfiles);
    return { pool, accounts };
  } catch {
    if (pool) await pool.end();
    console.error('Booth account service disabled: verify private configuration and schema.');
  }
}

async function main(): Promise<void> {
  const database = process.env.TPV_QUEUE_MYSQL_DATABASE, socketPath = process.env.TPV_QUEUE_MYSQL_SOCKET, user = process.env.TPV_QUEUE_MYSQL_USER;
  const passwordFile = process.env.TPV_QUEUE_MYSQL_PASSWORD_FILE, webRoot = process.env.TPV_QUEUE_WEB_ROOT, ownersFile = process.env.TPV_QUEUE_OWNERS_FILE;
  const rawPort = process.env.TPV_QUEUE_PORT, publicOrigin = process.env.TPV_QUEUE_PUBLIC_ORIGIN;
  const screenOrigin = process.env.TPV_QUEUE_SCREEN_ORIGIN || undefined;
  if (process.argv.length !== 2 || !database || !/^[A-Za-z0-9_]{1,64}$/.test(database) || !validPath(socketPath) || !user || !/^[A-Za-z0-9_.-]{1,64}$/.test(user) ||
      !validPath(passwordFile) || !validPath(webRoot) || !validPath(ownersFile) ||
      !rawPort || !/^[1-9][0-9]{0,4}$/.test(rawPort) || Number(rawPort) > 65535 || !publicOrigin || process.env.TPV_QUEUE_TRUST_PROXY !== 'yes')
    throw new Error('Invalid relay configuration.');
  const localPresenceRequested = process.env.TPV_QUEUE_LOCAL_PRESENCE === 'yes';
  let adminActivity: ReturnType<typeof relayAdminActivityConfig>;
  try {
    const configured = relayAdminActivityConfig();
    if (configured?.port === Number(rawPort) || !configured && localPresenceRequested) throw new Error('Invalid relay activity configuration.');
    adminActivity = configured;
  } catch {
    console.error('Queue administration activity disabled: verify private configuration.');
  }
  const info = lstatSync(ownersFile);
  if (!info.isFile() || info.isSymbolicLink() || info.size < 1 || info.size > 64 * 1024 || (info.mode & 0o077) !== 0) throw new Error('Invalid private relay configuration.');
  const parsed: unknown = JSON.parse(readFileSync(ownersFile, 'utf8'));
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || Object.keys(parsed).length !== 1 || !('owners' in parsed) || !Array.isArray(parsed.owners))
    throw new Error('Invalid private relay configuration.');
  const passwordInfo = lstatSync(passwordFile);
  if (!passwordInfo.isFile() || passwordInfo.isSymbolicLink() || passwordInfo.size < 1 || passwordInfo.size > 4096 || (passwordInfo.mode & 0o077) !== 0)
    throw new Error('Invalid private relay configuration.');
  const password = readFileSync(passwordFile, 'utf8').replace(/\r?\n$/, '');
  if (!password || password.length > 1024) throw new Error('Invalid private relay configuration.');
  process.umask(0o077);
  const staticHandler = createSingerStaticHandler(webRoot);
  const pool = createPool({ socketPath, database, user, password, connectionLimit: 8, waitForConnections: true, queueLimit: 64,
    multipleStatements: false, supportBigNumbers: true, bigNumberStrings: true, connectTimeout: 5000 });
  let started = false;
  let mobile: Awaited<ReturnType<typeof configureAccounts>>;
  let closed: Promise<void> | undefined;
  let backgroundAlerts: BackgroundAlerts | undefined;
  const incidents = await configureIncidentReporter(__filename, process.env, () => console.error('Incident counters disabled: verify private aggregate storage.'));
  const closeDependencies = () => closed ??= (async () => {
    backgroundAlerts?.stop();
    try { await incidents?.close(); } catch { /* Optional counters cannot interrupt relay cleanup. */ }
    await Promise.all([pool.end(), mobile?.pool.end()]);
  })();
  try {
    const store = new MySqlRelayStore(pool, { publicOrigin, retainedOwnerIds: (parsed.owners as RelayOwner[]).map(owner => owner.id) });
    await store.initializeRuntime();
    const broker = new RelayBroker(store);
    const localPresence = adminActivity && localPresenceRequested ? new LocalShowPresence({ now: store.now }) : undefined;
    mobile = await configureAccounts(socketPath);
    let spotifyArtists: SpotifyArtistImports | undefined;
    if (mobile && process.env.TPV_SPOTIFY_ARTISTS === 'yes') {
      try {
        const credential = privateValue(process.env.TPV_SPOTIFY_ARTISTS_TOKEN_FILE);
        spotifyArtists = new SpotifyArtistImports(process.env.TPV_SPOTIFY_CLIENT_ID ?? '', publicOrigin,
          spotifyGatewayProvider(credential), Date.now, spotifyGatewayNativeProvider(credential));
      } catch {
        console.error('Spotify artist import disabled: verify private configuration.');
      }
    }
    let backgroundAlertPlatforms: PushPlatform[] = [];
    if (mobile && process.env.TPV_BACKGROUND_ALERTS === 'yes') {
      try {
        const platforms = (process.env.TPV_PUSH_PLATFORMS ?? '').split(',');
        if (!platforms.length || !platforms.every(isPushPlatform) || new Set(platforms).size !== platforms.length)
          throw new Error('Invalid push configuration.');
        const pushStore = new MySqlBackgroundPushStore(mobile.pool);
        await pushStore.check();
        const provider = gatewayPushProvider(privateValue(process.env.TPV_PUSH_GATEWAY_TOKEN_FILE));
        backgroundAlerts = new BackgroundAlerts(pushStore, provider, async room => {
          const live = await broker.lookup(room.slug);
          return !!live?.online && live.roomId === room.roomId && live.generation === room.generation;
        });
        backgroundAlertPlatforms = platforms;
      } catch { console.error('Background alerts disabled: verify schema and private configuration.'); }
    }
    const service = await startQueueRelayService({ publicOrigin, screenOrigin, owners: parsed.owners as RelayOwner[], broker, staticHandler, trustProxy: true,
      port: Number(rawPort), adminActivity, localPresence, closeDependencies,
      isReady: () => store.isAvailable(), mobileEnabled: process.env.TPV_QUEUE_MOBILE === 'yes', mobileAccounts: mobile?.accounts, spotifyArtists,
      spotifyNativeAuth: process.env.TPV_SPOTIFY_NATIVE_AUTH === 'yes' && process.env.TPV_SPOTIFY_CLIENT_ID === SPOTIFY_NATIVE_CLIENT_ID,
      backgroundAlerts, backgroundAlertPlatforms, incidents,
      onAdminActivityFailure: () => console.error('Queue administration activity listener unavailable.'),
      onFailure: () => { process.exitCode = 1; console.error('Queue relay stopped unexpectedly.'); } });
    started = true;
    console.log('Queue relay listening on loopback.');
    const stop = () => { void service.stop().catch(() => { process.exitCode = 1; console.error('Queue relay shutdown failed.'); }); };
    process.once('SIGTERM', stop); process.once('SIGINT', stop);
  } finally { if (!started) await closeDependencies(); }
}
if (!isMainThread) runIncidentAggregateWorker(workerData);
else main().catch(() => { process.exitCode = 1; console.error('Queue relay failed to start.'); });
