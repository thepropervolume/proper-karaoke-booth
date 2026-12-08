import { isDropboxId, type DropboxFolder } from '../domain/dropbox-cloud';

const API = 'https://api.dropboxapi.com/2/';
const CONTENT = 'https://content.dropboxapi.com/2/';
export const MAX_DROPBOX_FILE_BYTES = 1024 * 1024 * 1024;
const MAX_LIST_PAGES = 100;
const MAX_ENTRIES = 30_000;
const MAX_JSON_BYTES = 4 * 1024 * 1024;

type JsonObject = Record<string, unknown>;
export type DropboxVideo = DropboxFolder & { rev: string; size: number; contentHash: string };
export type DropboxToken = { access: string; expiresAt: number; refresh?: string; accountId?: string };
export class DropboxApiError extends Error {
  constructor(readonly reason: 'auth' | 'missing' | 'request') {
    super(reason === 'auth' ? 'Dropbox needs you to sign in again.' :
      reason === 'missing' ? 'Dropbox could not find this item. Choose or refresh the folder in My Sources.' :
        'Dropbox could not complete the request. Check your connection and try again.');
  }
}

function object(value: unknown): JsonObject {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new DropboxApiError('request');
  return value as JsonObject;
}

function folderFields(value: JsonObject): DropboxFolder | undefined {
  const { id, name, path_lower: path, path_display: display } = value;
  if (!isDropboxId(id) || typeof name !== 'string' || !name || name.length > 255 ||
      typeof path !== 'string' || !path.startsWith('/') || path.length > 4096) return;
  return { id, name, path: typeof display === 'string' && display.startsWith('/') && display.length <= 4096 ? display : path };
}

export function dropboxVideo(value: unknown): DropboxVideo | undefined {
  const entry = object(value);
  if (entry['.tag'] !== undefined && entry['.tag'] !== 'file' || entry.is_downloadable === false) return;
  const folder = folderFields(entry);
  const { rev, size, content_hash: contentHash } = entry;
  if (!folder || !/\.mp4$/i.test(folder.name) || typeof rev !== 'string' || !/^[a-z0-9]{5,128}$/i.test(rev) ||
      typeof size !== 'number' || !Number.isSafeInteger(size) || size < 1 || size > MAX_DROPBOX_FILE_BYTES ||
      typeof contentHash !== 'string' || !/^[a-f0-9]{64}$/.test(contentHash)) return;
  return { ...folder, rev, size, contentHash };
}

async function json(response: Response): Promise<JsonObject> {
  if (!response.body) throw new DropboxApiError('request');
  const reader = response.body.getReader(), chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.length;
      if (bytes > MAX_JSON_BYTES) throw new DropboxApiError('request');
      chunks.push(value);
    }
    return object(JSON.parse(Buffer.concat(chunks).toString('utf8')));
  } catch { throw new DropboxApiError('request'); }
  finally { await reader.cancel().catch(() => {}); }
}

export class DropboxApi {
  constructor(private readonly request: typeof fetch = (url, init) => fetch(url, init)) {}

  private async send(url: string, init: RequestInit, signal: AbortSignal, timeout = 30_000): Promise<Response> {
    const combined = AbortSignal.any([signal, AbortSignal.timeout(timeout)]);
    let response: Response;
    try { response = await this.request(url, { ...init, redirect: 'error', method: 'POST', signal: combined }); }
    catch { signal.throwIfAborted(); throw new DropboxApiError('request'); }
    if (response.ok) return response;
    const tokenError = response.status === 400 && url === 'https://api.dropboxapi.com/oauth2/token'
      ? await json(response).catch(() => null) : null;
    await response.body?.cancel().catch(() => {});
    if (response.status === 401 || tokenError?.error === 'invalid_grant') throw new DropboxApiError('auth');
    if (response.status === 409) throw new DropboxApiError('missing');
    throw new DropboxApiError('request');
  }

  async token(key: string, parameters: Record<string, string>, signal: AbortSignal): Promise<DropboxToken> {
    const body = new URLSearchParams({ ...parameters, client_id: key });
    const token = await json(await this.send('https://api.dropboxapi.com/oauth2/token',
      { body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }, signal));
    const { access_token: access, refresh_token: refresh, account_id: accountId, expires_in: expires } = token;
    if (typeof access !== 'string' || !/^[A-Za-z0-9._~-]{16,8192}$/.test(access) ||
        typeof expires !== 'number' || expires <= 0 || expires > 86400 ||
        refresh !== undefined && (typeof refresh !== 'string' || !/^[A-Za-z0-9._~-]{16,4096}$/.test(refresh)) ||
        accountId !== undefined && (typeof accountId !== 'string' || !/^dbid:[A-Za-z0-9_-]{1,200}$/.test(accountId)))
      throw new DropboxApiError('request');
    return { access, expiresAt: Date.now() + expires * 1000, refresh, accountId };
  }

  private async rpc(access: string, path: string, body: JsonObject, signal: AbortSignal) {
    return json(await this.send(API + path, {
      headers: { Authorization: 'Bearer ' + access, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }, signal));
  }

  async folder(access: string, id: string, signal: AbortSignal) {
    const value = await this.rpc(access, 'files/get_metadata', { path: id }, signal);
    const result = value['.tag'] === 'folder' && folderFields(value);
    if (!result || result.id !== id) throw new DropboxApiError('missing');
    return { ...result, lowerPath: value.path_lower as string };
  }

  async video(access: string, id: string, signal: AbortSignal) {
    const value = await this.rpc(access, 'files/get_metadata', { path: id }, signal);
    const result = dropboxVideo(value);
    if (!result || result.id !== id) throw new DropboxApiError('missing');
    return { ...result, lowerPath: value.path_lower as string };
  }

  private async list(access: string, path: string, recursive: boolean, signal: AbortSignal) {
    const results: JsonObject[] = [];
    const seen = new Set<string>();
    let page = await this.rpc(access, 'files/list_folder', {
      path, recursive, include_mounted_folders: true, include_non_downloadable_files: false, limit: 1000,
    }, signal);
    while (true) {
      const { entries, has_more: more, cursor } = page;
      if (!Array.isArray(entries) || typeof more !== 'boolean' || results.length + entries.length > MAX_ENTRIES)
        throw new Error('This Dropbox folder is too large or could not be listed. Choose a smaller folder.');
      results.push(...entries.map(object));
      if (!more) return results;
      if (typeof cursor !== 'string' || !cursor || cursor.length > 8192 || seen.size >= MAX_LIST_PAGES - 1 || seen.has(cursor))
        throw new Error('Dropbox could not finish listing the folder. Choose a smaller folder or try again.');
      seen.add(cursor);
      page = await this.rpc(access, 'files/list_folder/continue', { cursor }, signal);
    }
  }

  async folders(access: string, path: string, signal: AbortSignal): Promise<DropboxFolder[]> {
    const entries = await this.list(access, path, false, signal);
    return entries.flatMap(entry => {
      const item = entry['.tag'] === 'folder' ? folderFields(entry) : undefined;
      return item ? [item] : [];
    }).sort((a, b) => a.name.localeCompare(b.name));
  }

  async videos(access: string, folder: DropboxFolder & { lowerPath: string }, signal: AbortSignal): Promise<DropboxVideo[]> {
    const entries = await this.list(access, folder.id, true, signal);
    const videos = new Map<string, DropboxVideo>();
    for (const entry of entries) {
      const video = dropboxVideo(entry);
      if (video && typeof entry.path_lower === 'string' && entry.path_lower.startsWith(folder.lowerPath + '/')) videos.set(video.id, video);
    }
    return [...videos.values()];
  }

  async download(access: string, expected: DropboxVideo, signal: AbortSignal) {
    const response = await this.send(CONTENT + 'files/download', { headers: {
      Authorization: 'Bearer ' + access,
      'Dropbox-API-Arg': JSON.stringify({ path: 'rev:' + expected.rev }),
    } }, signal, 300_000);
    try {
      const entry = dropboxVideo(JSON.parse(response.headers.get('Dropbox-API-Result') ?? 'null'));
      if (!response.body || !entry || entry.id !== expected.id || entry.rev !== expected.rev ||
          entry.size !== expected.size || entry.contentHash !== expected.contentHash) throw new DropboxApiError('request');
      return response.body;
    } catch {
      await response.body?.cancel().catch(() => {});
      throw new Error('The Dropbox video changed during preparation. Refresh your Dropbox folder and try again.');
    }
  }
}
