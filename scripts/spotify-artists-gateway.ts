/** Optional private fixed-purpose Spotify OAuth exchange gateway. */
import { lstatSync, readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { createSpotifyGateway, SPOTIFY_GATEWAY_PORT, spotifyNativeProvider, spotifyProvider } from '../src/relay/spotify-artists-gateway';

function tokenValue(path: string | undefined): string {
  if (!path || !isAbsolute(path)) throw new Error('Invalid Spotify gateway configuration.');
  const info = lstatSync(path);
  if (!info.isFile() || info.isSymbolicLink() || info.size > 45 || (info.mode & 0o077) !== 0)
    throw new Error('Invalid Spotify gateway configuration.');
  const token = readFileSync(path, 'utf8').replace(/\r?\n$/, '');
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new Error('Invalid Spotify gateway configuration.');
  return token;
}

try {
  const clientId = process.env.TPV_SPOTIFY_CLIENT_ID, origin = process.env.TPV_QUEUE_PUBLIC_ORIGIN;
  if (process.argv.length !== 2 || !clientId || !origin) throw new Error('Invalid Spotify gateway configuration.');
  const server = createSpotifyGateway(tokenValue(process.env.TPV_SPOTIFY_ARTISTS_TOKEN_FILE), spotifyProvider(clientId, origin), spotifyNativeProvider());
  server.once('error', () => { console.error('Spotify import gateway failed to listen.'); process.exitCode = 1; });
  server.listen(SPOTIFY_GATEWAY_PORT, '127.0.0.1', () => console.log('Spotify import gateway listening on loopback.'));
  const stop = () => server.close();
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
} catch {
  process.exitCode = 1;
  console.error('Spotify import gateway disabled: verify private configuration.');
}
