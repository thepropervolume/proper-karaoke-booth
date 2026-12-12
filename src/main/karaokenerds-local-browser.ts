import { existsSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { parseCommunityCatalog } from '../catalog/karaokenerds';
import { youtubeVideoId } from '../catalog/karaokenerds-brand-map';
import { browseKey, type CatalogBrowseFilter } from '../domain/catalog-browse';
import { karaokeBrand } from '../domain/karaoke-brand';
import { karaokeNerdsAddedDay } from '../catalog/karaokenerds-date';
import { verifiedProducerCatalogNumber } from '../catalog/producer-track-code';
import { recentTrackRange } from '../domain/latest-tracks';

export type LocalCatalogTrack = { id: number | string; artist: string; title: string; brand: string | null; brandSlug?: string; brandCode?: string; brandName?: string; catalogNumber?: string; youtubeId: string | null; dateAdded?: string; uploadDate?: string; durationSeconds?: number };
export type LocalCatalogResult =
  | { status: 'ready'; tracks: LocalCatalogTrack[]; limited: boolean; nextCursor?: string | null; lastSuccess: number | null; source?: 'shared' | 'offline-cache'; fetchedAt?: number; stale?: boolean; revision?: string | null; cachePersisted?: boolean }
  | { status: 'missing' | 'unavailable' | 'uninitialized' | 'unauthorized' | 'forbidden' | 'configuration-error' | 'rate-limited' | 'timed-out' | 'invalid-request' | 'invalid-response'; tracks: []; limited: false; lastSuccess: null };

type ProducerMetadata = { youtube_id: string; brand_slug: string; producer_track_code: string | null; code_source: string | null };
type Entry = { track: LocalCatalogTrack; search: string; upstreamBrand: string };
const normalize = (value: string) => value.normalize('NFKC').toLocaleLowerCase().trim();
const PAGE_SIZE = 50;
const LOCAL_CURSOR = /^local_([a-f0-9]{64})_([1-9]\d{0,6})$/;

/** A local, read-only view. It never opens an absent database or refreshes the feed. */
export class LocalCommunityBrowser {
  private db: DatabaseSync | null = null;
  private identity = '';
  private dataVersion = -1;
  private entries: Entry[] = [];
  private snapshotDigest = '';
  private lastSuccess: number | null = null;

  constructor(private readonly path: string) {}

  close(): void { this.db?.close(); this.db = null; this.identity = ''; this.dataVersion = -1; this.entries = []; this.snapshotDigest = ''; }

  latest(days: number, cursor?: string, now = Date.now()): LocalCatalogResult {
    const range = recentTrackRange(days, now);
    if (!range) return { status: 'ready', tracks: [], limited: false, lastSuccess: this.lastSuccess };
    return this.search('', cursor, undefined, range);
  }

  search(value: unknown, cursor?: unknown, browse?: CatalogBrowseFilter,
    range?: NonNullable<ReturnType<typeof recentTrackRange>>): LocalCatalogResult {
    if (typeof value !== 'string' || value.length > 200 || /[\x00-\x1f\x7f]/u.test(value)) throw new Error('Invalid catalog search.');
    const query = normalize(value);
    if (!range && query.length < (browse ? 1 : 2)) throw new Error('Enter at least two characters to search.');
    const empty = (status: 'missing' | 'unavailable' | 'uninitialized' | 'invalid-request'): LocalCatalogResult => ({ status, tracks: [], limited: false, lastSuccess: null });
    const continuation = typeof cursor === 'string' ? LOCAL_CURSOR.exec(cursor) : null;
    if (cursor != null && !continuation) return empty('invalid-request');
    try {
      if (!existsSync(this.path)) { this.close(); return empty('missing'); }
      const stats = statSync(this.path);
      if (!stats.isFile()) { this.close(); return empty('unavailable'); }
      const identity = `${stats.dev}:${stats.ino}:${stats.size}:${stats.mtimeMs}`;
      if (!this.db || this.identity !== identity) {
        this.close(); this.db = new DatabaseSync(this.path, { readOnly: true }); this.identity = identity;
      }
      const db = this.db;
      const version = (db.prepare('PRAGMA data_version').get() as { data_version: number }).data_version;
      if (version !== this.dataVersion) {
        db.exec('BEGIN');
        try {
          const row = db.prepare('SELECT snapshot, last_success FROM community_catalog WHERE id = 1').get() as { snapshot: string | null; last_success: number | null } | undefined;
          if (!row || row.snapshot === null) { db.exec('COMMIT'); this.entries = []; this.dataVersion = -1; return empty('uninitialized'); }
          if (typeof row.snapshot !== 'string' || Buffer.byteLength(row.snapshot, 'utf8') > 64 * 1024 * 1024) throw new Error('Invalid catalog.');
          const catalog = parseCommunityCatalog(JSON.parse(row.snapshot));
          const mappingsExist = db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='community_brand_mappings'").get();
          const hasSlugs = mappingsExist && (db.prepare('PRAGMA table_info(community_brand_mappings)').all() as {name:string}[]).some(column => column.name === 'slug');
          const mappings = mappingsExist ? db.prepare(`SELECT upstream_brand, display_name${hasSlugs ? ', slug' : ''} FROM community_brand_mappings`).all() as { upstream_brand: string; display_name: string; slug?: string }[] : [];
          const brands = new Map(mappings.map(item => [item.upstream_brand, item.display_name]));
          const slugs = new Map(mappings.filter(item => item.slug && /^[A-Za-z0-9][A-Za-z0-9_-]{0,199}$/.test(item.slug)).map(item => [item.upstream_brand, item.slug!]));
          const producerColumns = new Set((db.prepare('PRAGMA table_info(community_video_metadata)').all() as { name: string }[]).map(column => column.name));
          const producerRows = ['youtube_id', 'brand_slug', 'producer_track_code', 'code_source'].every(column => producerColumns.has(column))
            ? db.prepare(`SELECT youtube_id, brand_slug, producer_track_code, code_source
                FROM community_video_metadata WHERE producer_track_code IS NOT NULL ORDER BY youtube_id`).all() as ProducerMetadata[] : [];
          const byVideo = new Map<string, ProducerMetadata | null>();
          for (const video of producerRows) byVideo.set(video.youtube_id, byVideo.has(video.youtube_id) ? null : video);
          const videoIds = catalog.Items.map(item => youtubeVideoId(item.Watch));
          const videoCounts = new Map<string, number>();
          for (const id of videoIds) if (id && byVideo.has(id)) videoCounts.set(id, (videoCounts.get(id) ?? 0) + 1);
          this.entries = catalog.Items.map((item, index) => {
            const dateAdded = karaokeNerdsAddedDay(item.Created), brandName = brands.get(item.Brand), brandSlug = slugs.get(item.Brand);
            const youtubeId = videoIds[index], video = youtubeId && videoCounts.get(youtubeId) === 1 ? byVideo.get(youtubeId) : undefined;
            const catalogNumber = video && video.brand_slug === brandSlug
              ? verifiedProducerCatalogNumber(item.Brand, video.producer_track_code, video.code_source) : undefined;
            const track = { id: item.Id, artist: item.Artist, title: item.Title, brand: brandName ?? null, ...(brandSlug ? { brandSlug } : {}), youtubeId,
              brandCode: item.Brand, ...(brandName ? { brandName } : {}), ...(dateAdded ? { dateAdded } : {}), ...(catalogNumber ? { catalogNumber } : {}) };
            return { track, upstreamBrand: item.Brand, search: normalize(`${track.artist} ${track.title} ${track.brand ?? ''}`) };
          });
          this.snapshotDigest = createHash('sha256').update(row.snapshot).update(JSON.stringify(mappings)).update(JSON.stringify(producerRows)).digest('hex');
          this.lastSuccess = typeof row.last_success === 'number' && Number.isSafeInteger(row.last_success) && row.last_success >= 0 ? row.last_success : null;
          db.exec('COMMIT'); this.dataVersion = version;
        } catch (error) { try { db.exec('ROLLBACK'); } catch { /* Connection is already unusable. */ } throw error; }
      }
      const terms = browse || range ? [] : query.split(/\s+/u);
      const pageKey = createHash('sha256').update(JSON.stringify([this.snapshotDigest, terms, browse, ...(range ? [range] : [])])).digest('hex');
      if (continuation && continuation[1] !== pageKey) return empty('invalid-request');
      const offset = continuation ? Number(continuation[2]) : 0;
      const matches: LocalCatalogTrack[] = [];
      const seenVideos = new Set<string>();
      let skipped = 0;
      const entries = range ? this.entries.filter(({ track }) => track.youtubeId && track.dateAdded && track.dateAdded >= range.from && track.dateAdded <= range.through)
        .sort((a, b) => b.track.dateAdded!.localeCompare(a.track.dateAdded!)) : this.entries;
      for (const entry of entries) {
        if (!terms.every(term => entry.search.includes(term))) continue;
        if (browse && ('artist' in browse ? browseKey(entry.track.artist) !== browseKey(browse.artist) :
          ![entry.upstreamBrand, entry.track.brandSlug, karaokeBrand(entry.track.brand)?.code].some(brand => !!brand && browseKey(brand) === browseKey(browse.brand)))) continue;
        const videoId = entry.track.youtubeId;
        if (videoId) {
          if (seenVideos.has(videoId)) continue;
          seenVideos.add(videoId);
        }
        if (skipped < offset) { skipped++; continue; }
        matches.push(entry.track);
        if (matches.length > PAGE_SIZE) break;
      }
      if (skipped !== offset) return empty('invalid-request');
      const limited = matches.length > PAGE_SIZE;
      return { status: 'ready', tracks: matches.slice(0, PAGE_SIZE), limited,
        nextCursor: limited ? ['local', pageKey, offset + PAGE_SIZE].join('_') : null, lastSuccess: this.lastSuccess };
    } catch { this.close(); return empty('unavailable'); }
  }
}
