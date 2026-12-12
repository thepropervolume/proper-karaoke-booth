import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { chmod, lstat, mkdir, mkdtemp, realpath, rename, rmdir, unlink } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { YtDlpChannel } from '../domain/media-tools';

type Asset = { name: string; bytes: number; sha256: string };
type Release = { repository: string; version: string; assets: Record<'win32' | 'darwin' | 'linux', Asset> };

/** Official release tags and SHA2-256SUMS. Advance pins in code review. */
const releases: Record<YtDlpChannel, Release> = {
  stable: {
    repository: 'yt-dlp', version: '2026.12.06', assets: {
      win32: { name: 'yt-dlp.exe', bytes: 23634477, sha256: 'ac8abef21e2c2a6a341cff7969b05497aad40390b22beb5ab1bd1cdcf8792df5' },
      darwin: { name: 'yt-dlp_macos', bytes: 37491008, sha256: '4cc85940e10e5d7f8705d1461dba87fda6d9f703fc3ea3de978349c4492c1417' },
      linux: { name: 'yt-dlp_linux', bytes: 41146552, sha256: 'babeaad74de6d6457ea026b3934fff8de57e0d65a353d93895957af07c427046' },
    },
  },
  nightly: {
    repository: 'yt-dlp-nightly-builds', version: '2026.12.10.232943', assets: {
      win32: { name: 'yt-dlp.exe', bytes: 23677239, sha256: '9f845120b34be612645ae913c76e641d3f14712a6169bb4411029ca222dae8ad' },
      darwin: { name: 'yt-dlp_macos', bytes: 37503488, sha256: '448b5df0a29ca45b07b951492fb644fc410e5d92ae4dea413cff84a1a4a98ca1' },
      linux: { name: 'yt-dlp_linux', bytes: 41186680, sha256: '5568a8775108cd91eb6f17a192c60a21672bfe38d3a4244cb7c57e685676846d' },
    },
  },
};

export type PinnedMediaTool = Asset & { version: string; url: string };
export function pinnedYtDlp(channel: YtDlpChannel, platform = process.platform, arch = process.arch): PinnedMediaTool | null {
  if (platform !== 'win32' && platform !== 'darwin' && platform !== 'linux') return null;
  if (arch !== 'x64' && !(platform === 'darwin' && arch === 'arm64')) return null;
  const release = releases[channel], asset = release.assets[platform];
  return { ...asset, version: release.version, url: `https://github.com/yt-dlp/${release.repository}/releases/download/${release.version}/${asset.name}` };
}

const identicalPath = (a: string, b: string) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
const approvedAssets = new Set(['https://release-assets.githubusercontent.com', 'https://objects.githubusercontent.com']);

export class ManagedMediaToolsError extends Error {}

class SharedToolsProfile extends ManagedMediaToolsError {}

async function trustedProfileParents(profile: string, uid: number): Promise<void> {
  for (let path = profile; ; path = dirname(path)) {
    const entry = await lstat(path);
    // A root-owned sticky parent such as /tmp permits users to create
    // entries without allowing them to replace another user's directory.
    if (!entry.isDirectory() || (entry.uid !== uid && entry.uid !== 0) ||
        ((entry.mode & 0o022) !== 0 && !(entry.uid === 0 && (entry.mode & 0o1000) !== 0)))
      throw new SharedToolsProfile('The app data path must resolve to a directory protected from other users. Choose a custom yt-dlp executable or check your app data permissions.');
    if (dirname(path) === path) return;
  }
}

/** Managed executables come directly from the upstream publisher. Never run a
 * downloaded file until its byte length and the repository pin agree. */
export class ManagedMediaTools {
  private readonly pending = new Map<YtDlpChannel, Promise<string>>();

  constructor(private readonly root: string, private readonly fetchAsset: typeof fetch = fetch,
    private readonly pin: (channel: YtDlpChannel) => PinnedMediaTool | null = pinnedYtDlp,
    private readonly fallbackRoots: readonly string[] = []) {}

  private destination(root: string, channel: YtDlpChannel, asset: PinnedMediaTool): string {
    return join(root, `${channel}-${asset.version}-${asset.name}`);
  }

  private async checkedCacheRoot(path: string, create: boolean): Promise<string> {
    if (!isAbsolute(path)) throw new ManagedMediaToolsError('The managed tools folder is unavailable.');
    // A Linux profile may live below a linked home or XDG directory. Anchor
    // the cache to its canonical parent and require the tools folder itself
    // to remain an owner-controlled real directory.
    const profilePath = dirname(path);
    if (create) await mkdir(profilePath, { recursive: true, mode: 0o700 });
    const profile = await realpath(profilePath);
    const uid = process.getuid?.();
    if (uid !== undefined) await trustedProfileParents(profile, uid);
    else if (!identicalPath(profile, profilePath)) throw new ManagedMediaToolsError('The managed tools folder is unavailable.');
    const root = join(profile, basename(path));
    if (create) await mkdir(root, { mode: 0o700 }).catch(error => { if (error.code !== 'EEXIST') throw error; });
    const info = await lstat(root);
    if (!info.isDirectory() || uid !== undefined && (info.uid !== uid || (info.mode & 0o022) !== 0) ||
        !identicalPath(await realpath(root), root))
      throw new ManagedMediaToolsError('The managed tools folder must be a private directory in your app profile. Choose a custom yt-dlp executable or check your app data permissions.');
    return root;
  }

  private async cacheRoot(create: boolean): Promise<string> {
    try { return await this.checkedCacheRoot(this.root, create); }
    catch (error) {
      if (!(error instanceof SharedToolsProfile)) throw error;
      // A private folder inside a group-writable ancestor can still be
      // replaced through that ancestor. Keep the verified executables in a
      // separate owner-controlled cache while reading settings as usual.
      for (const candidate of this.fallbackRoots) {
        const fallback = await this.checkedCacheRoot(candidate, create).catch(() => null);
        if (fallback) return fallback;
      }
      throw error;
    }
  }

  private async verify(path: string, asset: PinnedMediaTool): Promise<boolean> {
    try {
      const info = await lstat(path);
      const uid = process.getuid?.();
      if (!info.isFile() || info.size !== asset.bytes || uid !== undefined && (info.uid !== uid || (info.mode & 0o122) !== 0o100)) return false;
      const hash = createHash('sha256');
      for await (const chunk of createReadStream(path)) hash.update(chunk);
      const after = await lstat(path);
      return after.isFile() && info.ino === after.ino && info.dev === after.dev && info.size === after.size &&
        info.mtimeMs === after.mtimeMs && hash.digest('hex') === asset.sha256;
    } catch { return false; }
  }

  async status(channel: YtDlpChannel): Promise<{ version: string | null; ready: boolean }> {
    const asset = this.pin(channel);
    if (!asset) return { version: null, ready: false };
    const root = await this.cacheRoot(false).catch(() => null);
    return { version: asset.version, ready: !!root && await this.verify(this.destination(root, channel, asset), asset) };
  }

  async prepare(channel: YtDlpChannel): Promise<string> {
    let task = this.pending.get(channel);
    if (!task) {
      task = this.install(channel);
      this.pending.set(channel, task);
    }
    try { return await task; } finally { if (this.pending.get(channel) === task) this.pending.delete(channel); }
  }

  private async install(channel: YtDlpChannel): Promise<string> {
    const asset = this.pin(channel);
    if (!asset) throw new ManagedMediaToolsError('Managed yt-dlp is unavailable for this operating system and architecture.');
    const root = await this.cacheRoot(true).catch(error => {
      if (error instanceof ManagedMediaToolsError) throw error;
      throw new ManagedMediaToolsError('Could not create or write the managed tools folder in your app profile. Check its permissions and free space.');
    });
    const destination = this.destination(root, channel, asset);
    if (await this.verify(destination, asset)) return destination;
    const temporary = await mkdtemp(join(root, '.download-'));
    const stage = join(temporary, 'binary');
    try {
      const request = { redirect: 'manual', credentials: 'omit', signal: AbortSignal.timeout(90_000) } as const;
      let response = await this.fetchAsset(asset.url, request);
      if (response.status === 302 || response.status === 307) {
        const location = response.headers.get('location');
        const redirect = location && new URL(location);
        await response.body?.cancel();
        if (!redirect || !approvedAssets.has(redirect.origin) || redirect.username || redirect.password)
          throw new Error('Unexpected download location.');
        response = await this.fetchAsset(redirect.href, request);
      }
      if (!response.ok || !response.body) { await response.body?.cancel(); throw new Error('Download unavailable.'); }
      const hash = createHash('sha256');
      let bytes = 0;
      const verify = new Transform({ transform(chunk: Buffer, _encoding, done) {
        bytes += chunk.length;
        if (bytes > asset.bytes) { done(new Error('Download exceeds pinned size.')); return; }
        hash.update(chunk); done(null, chunk);
      } });
      await pipeline(Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]), verify,
        createWriteStream(stage, { flags: 'wx', mode: 0o600 }), { signal: request.signal });
      if (bytes !== asset.bytes || hash.digest('hex') !== asset.sha256) throw new Error('Download failed its integrity check.');
      if (process.platform !== 'win32') await chmod(stage, 0o700);
      if (!identicalPath(await realpath(root), root) || !identicalPath(await realpath(temporary), temporary)) throw new Error('Invalid download folder.');
      await rename(stage, destination);
      return destination;
    } catch { throw new ManagedMediaToolsError('Could not prepare the verified yt-dlp build. Check your connection and try again in Preferences.'); }
    finally {
      await unlink(stage).catch(() => {});
      await rmdir(temporary).catch(() => {});
    }
  }
}
