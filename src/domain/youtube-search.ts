import { compileSongBlacklist, type GlobalSongBlacklist } from './song-blacklist';
import { libraryDate } from './library-result-fields';

export type YouTubeSearchMode = 'karaoke-channels' | 'approved-channels';
export type YouTubeSearchPreferences = { youtubeSearchEnabled: boolean; youtubeSearchMode: YouTubeSearchMode;
  youtubeApprovedChannels: string[]; youtubeBlockedChannels: string[] };
export const MAX_YOUTUBE_SEARCH_RESULTS = 20;
export const MAX_YOUTUBE_CHANNELS = 1000;
export const MAX_YOUTUBE_SEARCH_OUTPUT_BYTES = 2 * 1024 * 1024;
export const YOUTUBE_KARAOKE_QUALITY_NOTE = 'Karaoke titles and channel hints are filters, not a guarantee of audio quality or accurate lyrics.';
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const CHANNEL_ID = /^UC[A-Za-z0-9_-]{22}$/;
const HANDLE = /^@[\p{L}\p{N}\p{M}._\u00b7\u0387-]{1,30}$/u;
const KARAOKE = /(?:^|[^\p{L}\p{N}])karaoke(?:$|[^\p{L}\p{N}])/iu;

export function normalizeYouTubeChannel(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 512 || /[\x00-\x1f\x7f]/.test(value)) return null;
  const entry = value.trim();
  if (CHANNEL_ID.test(entry)) return entry; // Channel IDs are case sensitive.
  const handle = entry.normalize('NFKC');
  if (HANDLE.test(handle)) return handle.toLocaleLowerCase('en-US');
  try {
    const url = new URL(entry);
    if (url.protocol !== 'https:' || !['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(url.hostname) ||
        url.username || url.password || url.port || url.hash || url.search || /%2f|%5c/i.test(url.pathname)) return null;
    const path = decodeURIComponent(url.pathname);
    const match = /^\/(channel\/[^/]+|@[^/]+)(?:\/(?:videos|featured|shorts|streams|playlists))?\/?$/.exec(path);
    if (!match) return null;
    return normalizeYouTubeChannel(match[1].startsWith('channel/') ? match[1].slice(8) : match[1]);
  } catch { return null; }
}

export function parseYouTubeChannels(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > MAX_YOUTUBE_CHANNELS)
    throw new Error(`Use an array of at most ${MAX_YOUTUBE_CHANNELS} YouTube channel IDs or @handles.`);
  const seen = new Set<string>();
  return value.map(entry => {
    const channel = normalizeYouTubeChannel(entry);
    if (!channel) throw new Error('Invalid YouTube channel: use a UC channel ID, @handle or canonical HTTPS channel URL. Display names and legacy user URLs are not stable identities.');
    if (seen.has(channel)) throw new Error('Duplicate YouTube channel ID or @handle.');
    seen.add(channel); return channel;
  });
}

export function validYouTubeSearchQuery(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length >= 2 && value.length <= 200 && !/[\x00-\x1f\x7f]/.test(value);
}

export function youtubeKaraokeQuery(value: unknown): string {
  if (!validYouTubeSearchQuery(value)) throw new Error('Enter 2–200 characters to search YouTube karaoke.');
  const query = value.trim().replace(/\s+/gu, ' ');
  return KARAOKE.test(query) ? query : `${query} karaoke`;
}

export type YouTubeKaraokeSong = { provider: 'youtube'; videoId: string; title: string; artist: string | null;
  videoTitle: string; watchUrl: string; channelId: string; channelHandle: string | null; channelName: string;
  channelUrl: string; durationSeconds: number; channelApproval: 'host-approved' | 'karaoke-hint';
  dateAdded?: string;
  metadataSource: 'youtube-metadata' | 'video-title' | 'unparsed-video-title' };
export type YouTubeSearchFilterCounts = { examined: number; returned: number; invalid: number; duplicate: number;
  live: number; duration: number; notKaraoke: number; channelNotApproved: number; blockedChannel: number; blockedSong: number; restricted: number; unknownArtist: number };
export const emptyYouTubeSearchCounts = (): YouTubeSearchFilterCounts => ({ examined: 0, returned: 0, invalid: 0,
  duplicate: 0, live: 0, duration: 0, notKaraoke: 0, channelNotApproved: 0, blockedChannel: 0, blockedSong: 0, restricted: 0, unknownArtist: 0 });
export type YouTubeSearchStatus = 'ok' | 'disabled' | 'invalid-input' | 'configuration-error' | 'dependency-missing' |
  'unavailable' | 'invalid-response' | 'timed-out' | 'cancelled';
export type YouTubeSearchResult = { provider: 'youtube'; status: YouTubeSearchStatus; searchId: string | null;
  songs: YouTubeKaraokeSong[]; counts: YouTubeSearchFilterCounts; message: string; qualityNote: string };

export type YouTubeSearchBridge = {
  search(query: string): Promise<YouTubeSearchResult>; cancel(): Promise<void>;
  request(input: { searchId: string; videoId: string; singerId: string | null; additionalSingerIds?: readonly string[]; requestId: string }): Promise<{ ok: boolean; error?: string; notice?: string; versionId?: string }>;
  importSubscriptions(): Promise<{ channels: string[]; ignored: number } | null>;
};

const safeText = (value: unknown, maximum = 500): string | null => typeof value === 'string' && value.trim() &&
  value.length <= maximum && !/[\x00-\x1f\x7f]/.test(value) ? value.trim() : null;

/** This is a display suggestion, not verified musical metadata. Do not discard
 * the original title or use the suggestion as a cross-provider recording ID. */
const productionWords = /^(?:(?:karaoke|backing track|instrumental|version|lyrics|lyric video|without lead vocals|with (?:guide vocals|lyrics)|no (?:lead )?vocals|cover|original key|4k|u?hd|hq)[\s,./&-]*)+$/i;
const productionPhrase = /(?:karaoke|instrumental|backing track|lyrics|vocals)/i;
const bracketSuffix = /\s*(?:\(([^()]*)\)|\[([^\[\]]*)\]|\{([^{}]*)\})\s*$/u;
const segmentSuffix = /^(.+)\s+[-–—|•:]\s+(.+?)\s*$/u;
const inlineSuffix = /\s+(karaoke(?:\s+(?:version|instrumental|cover|with lyrics|lyrics|original key|4k|u?hd|hq))*|instrumental(?:\s+with lyrics)?|backing track|lyric video|with lyrics|no (?:lead )?vocals)\s*$/iu;

function cleanVideoTitle(title: string, channelName?: string): string {
  let result = title.replace(/^\s*karaoke(?:\s+version)?\s*[:|\-–—]\s*/i, '').trim();
  // Remove recognized production tags from the end, preserving musical titles like “One (Live)”.
  for (;;) {
    const segment = segmentSuffix.exec(result);
    const bracket = bracketSuffix.exec(result);
    const value = bracket ? (bracket[1] ?? bracket[2] ?? bracket[3]) : segment?.[2];
    if (value && (productionWords.test(value.trim()) && productionPhrase.test(value) ||
      !bracket && !!segment && !!channelName && value.trim().toLocaleLowerCase() === channelName.toLocaleLowerCase())) {
      result = (bracket ? result.slice(0, bracket.index) : segment![1]).trim();
      continue;
    }
    const cleaned = result.replace(inlineSuffix, '').trim().replace(/\s+[-–—|•:]$/, '');
    if (cleaned === result) return cleaned;
    result = cleaned;
  }
}

export function youtubeSongMetadata(videoTitle: string, artist: unknown, track: unknown, channelName?: string): Pick<YouTubeKaraokeSong, 'artist' | 'title' | 'metadataSource'> {
  const metadataArtist = safeText(artist), metadataTitle = safeText(track);
  if (metadataArtist && metadataTitle) return { artist: metadataArtist, title: metadataTitle, metadataSource: 'youtube-metadata' };
  const cleaned = cleanVideoTitle(videoTitle, channelName);
  const parts = cleaned.split(/\s+[-–—|:]\s+/u).map(part => cleanVideoTitle(part, channelName));
  if (parts.length === 2 && parts.every(part => !!safeText(part))) {
    const same = (left: string, right: string | null) => left.toLocaleLowerCase() === right?.toLocaleLowerCase();
    const reverse = same(parts[1], metadataArtist) || same(parts[0], metadataTitle);
    return { artist: metadataArtist ?? parts[reverse ? 1 : 0], title: metadataTitle ?? parts[reverse ? 0 : 1], metadataSource: 'video-title' };
  }
  const byline = /^(.+)\s+(?:in the style of|by)\s+(.+)$/iu.exec(cleaned);
  if (byline) return { artist: metadataArtist ?? cleanVideoTitle(byline[2], channelName), title: metadataTitle ?? cleanVideoTitle(byline[1], channelName), metadataSource: 'video-title' };
  return { artist: metadataArtist, title: metadataTitle ?? (cleaned || videoTitle), metadataSource: 'unparsed-video-title' };
}

function youtubePublicationDate(record: Record<string, unknown>): string | undefined {
  const date = libraryDate(record.release_date) ?? libraryDate(record.upload_date);
  if (date) return date;
  for (const timestamp of [record.release_timestamp, record.timestamp]) {
    if (typeof timestamp === 'number' && Number.isFinite(timestamp) && timestamp > 0 && timestamp < 253402300800)
      return new Date(timestamp * 1000).toISOString().slice(0, 10);
  }
  return undefined;
}

/** Accept metadata from yt-dlp only, reconstruct every URL, and explain filtered
 * results without returning raw tool output, cookies or private paths. */
export function filterYouTubeSearchEntries(value: unknown, preferences: YouTubeSearchPreferences & GlobalSongBlacklist): { songs: YouTubeKaraokeSong[]; counts: YouTubeSearchFilterCounts } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid YouTube search response.');
  const entries = (value as Record<string, unknown>).entries;
  if (!Array.isArray(entries) || entries.length > MAX_YOUTUBE_SEARCH_RESULTS) throw new Error('Invalid YouTube search response.');
  const approved = new Set(parseYouTubeChannels(preferences.youtubeApprovedChannels));
  const blocked = new Set(parseYouTubeChannels(preferences.youtubeBlockedChannels));
  const blacklist = compileSongBlacklist(preferences), seen = new Set<string>(), songs: YouTubeKaraokeSong[] = [], counts = emptyYouTubeSearchCounts();
  for (const entry of entries) {
    ++counts.examined;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) { ++counts.invalid; continue; }
    const record = entry as Record<string, unknown>, id = safeText(record.id), channelId = safeText(record.channel_id),
      title = safeText(record.title), channelName = safeText(record.channel) ?? safeText(record.uploader);
    if (!id || !VIDEO_ID.test(id) || !channelId || !CHANNEL_ID.test(channelId) || !title || !channelName) { ++counts.invalid; continue; }
    if (record.age_limit != null && (typeof record.age_limit !== 'number' || !Number.isFinite(record.age_limit) || record.age_limit < 0)) { ++counts.invalid; continue; }
    if (seen.has(id)) { ++counts.duplicate; continue; } seen.add(id);
    if (record.is_live === true || record.is_upcoming === true || ['is_live', 'is_upcoming', 'post_live'].includes(String(record.live_status))) { ++counts.live; continue; }
    const duration = record.duration;
    if (typeof duration !== 'number' || !Number.isFinite(duration) || duration < 45 || duration > 1800) { ++counts.duration; continue; }
    if ((typeof record.age_limit === 'number' && record.age_limit > 0) || ['private', 'premium_only', 'subscriber_only', 'needs_auth'].includes(String(record.availability))) { ++counts.restricted; continue; }
    const handles = [record.uploader_id, record.uploader_url, record.channel_url].map(normalizeYouTubeChannel).filter((ref): ref is string => !!ref && ref.startsWith('@'));
    const channelHandle = handles[0] ?? null;
    if (blocked.has(channelId) || handles.some(handle => blocked.has(handle))) { ++counts.blockedChannel; continue; }
    if (!KARAOKE.test(title)) { ++counts.notKaraoke; continue; }
    const hostApproved = approved.has(channelId) || handles.some(handle => approved.has(handle));
    const karaokeHint = KARAOKE.test(channelName) || handles.some(handle => /karaoke/i.test(handle));
    if (!hostApproved && (preferences.youtubeSearchMode === 'approved-channels' || !karaokeHint)) { ++counts.channelNotApproved; continue; }
    const metadata = youtubeSongMetadata(title, record.artist, record.track, channelName);
    const artist = metadata.artist;
    // A channel/production tag in one half of a title does not identify the artist.
    if (!artist || productionWords.test(artist) || /^(?:unknown(?: artist)?|various artists|n\/?a)$/i.test(artist) ||
        (metadata.metadataSource === 'video-title' && artist.localeCompare(channelName, undefined, { sensitivity: 'base' }) === 0)) {
      ++counts.unknownArtist;
      continue;
    }
    // Common video titles put artist and title in either order. Check both exact
    // candidates for exclusion while preserving the explicitly labelled display guess.
    const reverse = metadata.metadataSource === 'video-title' ? { artist: metadata.title, title: metadata.artist } : null;
    if (blacklist.isBlocked(metadata) || (reverse && blacklist.isBlocked(reverse))) { ++counts.blockedSong; continue; }
    const dateAdded = youtubePublicationDate(record);
    songs.push({ provider: 'youtube', videoId: id, ...metadata, videoTitle: title, ...(dateAdded ? { dateAdded } : {}),
      watchUrl: `https://www.youtube.com/watch?v=${id}`, channelId, channelHandle, channelName,
      channelUrl: `https://www.youtube.com/channel/${channelId}`, durationSeconds: duration,
      channelApproval: hostApproved ? 'host-approved' : 'karaoke-hint' }); ++counts.returned;
  }
  return { songs, counts };
}

type SubscriptionImport = { channels: string[]; ignored: number };
/** Import only the selected Takeout text; this never signs into Google or reads a browser. */
export function parseYouTubeSubscriptions(value: unknown): SubscriptionImport {
  if (typeof value !== 'string' || new TextEncoder().encode(value).length > MAX_YOUTUBE_SEARCH_OUTPUT_BYTES)
    throw new Error('Use a YouTube subscriptions CSV or JSON export smaller than 2 MiB.');
  const input = value.replace(/^\uFEFF/, '').trim(), channels: string[] = [], seen = new Set<string>(); let ignored = 0;
  const add = (candidate: unknown) => {
    const channel = normalizeYouTubeChannel(candidate);
    if (!channel || !CHANNEL_ID.test(channel) || seen.has(channel)) { ++ignored; return; }
    if (channels.length >= MAX_YOUTUBE_CHANNELS) throw new Error(`Import at most ${MAX_YOUTUBE_CHANNELS} subscriptions at once.`);
    seen.add(channel); channels.push(channel);
  };
  if (/^[\[{]/.test(input)) {
    let data: unknown; try { data = JSON.parse(input); } catch { throw new Error('The subscriptions JSON is invalid.'); }
    const rows = Array.isArray(data) ? data : data && typeof data === 'object' ? (data as Record<string, unknown>).items ?? (data as Record<string, unknown>).subscriptions : null;
    if (!Array.isArray(rows) || rows.length > 5000) throw new Error('Use a subscriptions JSON array or items/subscriptions collection.');
    for (const row of rows) {
      if (typeof row === 'string') { add(row); continue; }
      if (!row || typeof row !== 'object' || Array.isArray(row)) { ++ignored; continue; }
      const entry = row as Record<string, unknown>;
      const snippet = entry.snippet && typeof entry.snippet === 'object' ? entry.snippet as Record<string, unknown> : null;
      const resource = snippet?.resourceId && typeof snippet.resourceId === 'object' ? snippet.resourceId as Record<string, unknown> : null;
      add(resource?.channelId ?? entry.channelId ?? entry.channel_id);
    }
  } else {
    const rows: string[][] = [], row: string[] = []; let field = '', quoted = false, closed = false;
    const finishField = () => { if (field.length > 4096) throw new Error('Subscriptions CSV fields are too long.'); row.push(field); field = ''; closed = false; };
    for (let i = 0; i < input.length; ++i) {
      const character = input[i];
      if (quoted) { if (character === '"') { if (input[i + 1] === '"') { field += '"'; ++i; } else { quoted = false; closed = true; } } else field += character; }
      else if (character === ',' || character === '\n' || character === '\r') {
        finishField();
        if (character !== ',') { rows.push(row.splice(0)); if (character === '\r' && input[i + 1] === '\n') ++i; }
      } else if (character === '"' && !field && !closed) quoted = true;
      else { if (closed) throw new Error('Subscriptions CSV quoting is invalid.'); field += character; }
      if (field.length > 4096 || row.length > 20 || rows.length > 5001) throw new Error('Subscriptions CSV is too large.');
    }
    if (quoted) throw new Error('Subscriptions CSV quoting is incomplete.'); finishField(); rows.push(row);
    const header = rows.shift() ?? [], column = header.findIndex(name => name.trim().toLowerCase().replace(/[ _-]/g, '') === 'channelid');
    if (column < 0) throw new Error('Subscriptions CSV must include a Channel Id column from Google Takeout.');
    for (const row of rows) if (row.some(cell => cell.trim())) add(row[column]);
  }
  if (!channels.length) throw new Error('No valid UC channel IDs were found in the subscriptions export.');
  return { channels, ignored };
}
