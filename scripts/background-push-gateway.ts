/** Fixed-purpose optional APNs/FCM egress; runs independently of live queues. */
import { lstatSync, readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { apnsPushProvider, createPushGateway, fcmPushProvider, parseFcmConfig, PUSH_GATEWAY_PORT } from '../src/relay/background-push-provider';
import type { PushProvider } from '../src/relay/background-alerts';

function privateValue(path: string | undefined): string {
  if (!path || !isAbsolute(path) || /[\x00-\x1f\x7f]/.test(path)) throw new Error();
  const info = lstatSync(path);
  if (!info.isFile() || info.isSymbolicLink() || info.size < 1 || info.size > 16_384 || (info.mode & 0o077) !== 0) throw new Error();
  return readFileSync(path, 'utf8').trim();
}

try {
  if (process.argv.length !== 2) throw new Error();
  const env = process.env;
  const providers: Partial<Record<'ios' | 'android', PushProvider>> = {};
  if (env.TPV_APNS_KEY_FILE) {
    if (env.TPV_APNS_SANDBOX !== 'yes' && env.TPV_APNS_SANDBOX !== 'no') throw new Error();
    providers.ios = apnsPushProvider({ teamId: env.TPV_APNS_TEAM_ID ?? '', keyId: env.TPV_APNS_KEY_ID ?? '',
      privateKey: privateValue(env.TPV_APNS_KEY_FILE), sandbox: env.TPV_APNS_SANDBOX === 'yes' });
  }
  if (env.TPV_FCM_SERVICE_ACCOUNT_FILE) providers.android = fcmPushProvider(parseFcmConfig(JSON.parse(privateValue(env.TPV_FCM_SERVICE_ACCOUNT_FILE))));
  if (!Object.keys(providers).length) throw new Error();
  const server = createPushGateway(privateValue(env.TPV_PUSH_GATEWAY_TOKEN_FILE), async delivery => {
    const provider = providers[delivery.platform];
    if (!provider) throw new Error();
    return provider(delivery);
  });
  server.once('error', () => { console.error('Background push gateway failed to listen.'); process.exitCode = 1; });
  server.listen(PUSH_GATEWAY_PORT, '127.0.0.1', () => console.log('Background push gateway listening on loopback.'));
  const stop = () => server.close();
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
} catch {
  process.exitCode = 1;
  console.error('Background push gateway disabled: verify provider configuration.');
}
