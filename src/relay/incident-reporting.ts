/** Optional daily counters only. No raw event, client identity or room data is stored. */
import { closeSync, constants, fstatSync, lstatSync, openSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { DatabaseSync } from 'node:sqlite';

export const INCIDENT_ROUTE = '/v1/diagnostics/incidents';
export const INCIDENT_BODY_BYTES = 256;
export const INCIDENT_PLATFORMS = ['win32', 'linux', 'darwin'] as const;
export const INCIDENT_CATEGORIES = ['preparation', 'stall', 'decoder', 'renderer', 'process', 'shutdown', 'manual'] as const;
export type Incident = { version: 1; appVersion: string; platform: typeof INCIDENT_PLATFORMS[number]; category: typeof INCIDENT_CATEGORIES[number] };
/** Public HTTP accepts only an asynchronous reporter; production uses the isolated worker. */
export interface IncidentRecorder { record(incident: Incident): Promise<boolean> }
const DAY = 86_400_000, DAYS = 30, VERSIONS = 16, ROWS = 11_000, COUNT = 2_147_483_647;
const PAGES = 1024, PAGE_SIZE = 4096, MAX_BYTES = PAGES * PAGE_SIZE;
const SCHEMA = `CREATE TABLE incident_daily_counts (
  day TEXT NOT NULL, app_version TEXT NOT NULL, platform TEXT NOT NULL, category TEXT NOT NULL,
  count INTEGER NOT NULL CHECK(count>=1 AND count<=2147483647),
  PRIMARY KEY(day,app_version,platform,category)) WITHOUT ROWID`;
const canonicalVersion = (value: unknown): value is string => typeof value === 'string' && /^(?:0|[1-9][0-9]{0,2})\.(?:0|[1-9][0-9]{0,2})\.(?:0|[1-9][0-9]{0,2})$/.test(value);

export function parseIncident(value: unknown): Incident | null {
  try {
    if (!value || typeof value !== 'object' || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) return null;
    const item = value as Record<string, unknown>;
    if (Object.keys(item).sort().join(',') !== 'appVersion,category,platform,version' || item.version !== 1 ||
        !canonicalVersion(item.appVersion) || !(INCIDENT_PLATFORMS as readonly unknown[]).includes(item.platform) ||
        !(INCIDENT_CATEGORIES as readonly unknown[]).includes(item.category)) return null;
    return { version: 1, appVersion: item.appVersion, platform: item.platform as Incident['platform'], category: item.category as Incident['category'] };
  } catch { return null; }
}

/** The wire is a flat object of strings and one number; reject semantic duplicate keys, including escaped keys. */
export function parseIncidentJson(text: string): Incident | null {
  if (Buffer.byteLength(text, 'utf8') > INCIDENT_BODY_BYTES) return null;
  let offset = 0;
  const whitespace = () => { while (/[\t\n\r ]/.test(text[offset] ?? '') && offset < text.length) offset++; };
  const string = () => {
    const token = /"(?:[^"\\\x00-\x1f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"/y;
    token.lastIndex = offset;
    const match = token.exec(text); if (!match) throw new Error();
    offset = token.lastIndex; return JSON.parse(match[0]) as string;
  };
  try {
    whitespace(); if (text[offset++] !== '{') return null;
    const value: Record<string, unknown> = Object.create(null);
    whitespace(); if (text[offset] === '}') return null;
    for (;;) {
      whitespace(); const key = string();
      if (Object.hasOwn(value, key)) return null;
      whitespace(); if (text[offset++] !== ':') return null;
      whitespace();
      if (text[offset] === '"') value[key] = string();
      else {
        const number = /-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/y; number.lastIndex = offset;
        const match = number.exec(text); if (!match) return null;
        offset = number.lastIndex; value[key] = Number(match[0]);
      }
      whitespace();
      if (text[offset] === '}') { offset++; break; }
      if (text[offset++] !== ',') return null;
    }
    whitespace(); return offset === text.length ? parseIncident(value) : null;
  } catch { return null; }
}

/** Diagnostic traffic has its own bounded buckets and never consumes Live Queue's quotas. */
export class IncidentRateLimits {
  private entries = new Map<string, { count: number; until: number }>();
  private global = { count: 0, until: 0 };
  constructor(private readonly now: () => number = () => performance.now()) {}
  take(client: string): boolean {
    const now = this.now(); if (!Number.isFinite(now) || now < 0) return false;
    if (now >= this.global.until) this.global = { count: 0, until: now + 60_000 };
    if (++this.global.count > 120) return false;
    const prior = this.entries.get(client);
    if (prior && now < prior.until) return ++prior.count <= 6;
    for (const [key, value] of this.entries) if (value.until <= now) this.entries.delete(key);
    if (this.entries.size >= 1024) return false;
    this.entries.set(client, { count: 1, until: now + 60_000 }); return true;
  }
}

/** Linux operator state: a canonical private parent, a single-link 0600 file, and a closed schema. */
export class DailyIncidentCounts {
  private db: DatabaseSync | undefined;
  private fd: number | undefined;
  private failed = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  constructor(private readonly file: string, private readonly now: () => number = Date.now,
    private readonly onFailure: () => void = () => {}) {
    try {
      this.privateParent();
      try { this.fd = openSync(file, constants.O_RDWR | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        this.fd = openSync(file, constants.O_RDWR | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      }
      this.privateFile();
      this.db = new DatabaseSync(file);
      this.privateFile();
      const objects = this.db.prepare("SELECT type,name,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%'").all() as { type: string; name: string; sql: string }[];
      const version = (this.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
      if (version === 0 && objects.length === 0) {
        this.db.exec(`PRAGMA page_size=${PAGE_SIZE}; BEGIN EXCLUSIVE; ${SCHEMA}; PRAGMA user_version=1; COMMIT;`);
      } else if (version !== 1 || objects.length !== 1 || objects[0].type !== 'table' || objects[0].name !== 'incident_daily_counts' ||
          objects[0].sql.replace(/\s+/g, ' ').trim() !== SCHEMA.replace(/\s+/g, ' ').trim()) throw new Error();
      if ((this.db.prepare('PRAGMA page_size').get() as { page_size: number }).page_size !== PAGE_SIZE) throw new Error();
      this.db.exec(`PRAGMA max_page_count=${PAGES}; PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL;
        PRAGMA busy_timeout=0; PRAGMA temp_store=MEMORY; PRAGMA cache_size=-256; PRAGMA secure_delete=ON;`);
      const rows = this.db.prepare('SELECT day,app_version,platform,category,count FROM incident_daily_counts LIMIT 11001').all() as {
        day: string; app_version: string; platform: string; category: string; count: number }[];
      if (rows.length > ROWS || new Set(rows.map(row => row.app_version)).size > VERSIONS || rows.some(row =>
        !/^\d{4}-\d{2}-\d{2}$/.test(row.day) || !Number.isFinite(Date.parse(row.day + 'T00:00:00Z')) ||
        new Date(row.day + 'T00:00:00Z').toISOString().slice(0, 10) !== row.day ||
        !parseIncident({ version: 1, appVersion: row.app_version, platform: row.platform, category: row.category }) ||
        !Number.isInteger(row.count) || row.count < 1 || row.count > COUNT)) throw new Error();
      this.maintain(); this.schedule();
    } catch { this.close(); throw new Error('Incident aggregate configuration is unavailable.'); }
  }
  private privateParent(): void {
    if (!isAbsolute(this.file) || /[\x00-\x1f\x7f]/.test(this.file) || resolve(this.file) !== this.file ||
        realpathSync(dirname(this.file)) !== dirname(this.file) || typeof process.getuid !== 'function') throw new Error();
    const info = lstatSync(dirname(this.file));
    if (!info.isDirectory() || info.isSymbolicLink() || info.uid !== process.getuid() || (info.mode & 0o077) !== 0) throw new Error();
  }
  private privateFile(): void {
    if (this.fd === undefined) throw new Error();
    const info = fstatSync(this.fd), named = lstatSync(this.file);
    if (!info.isFile() || info.nlink !== 1 || info.uid !== process.getuid!() || (info.mode & 0o077) !== 0 || info.size > MAX_BYTES ||
        named.isSymbolicLink() || named.dev !== info.dev || named.ino !== info.ino) throw new Error();
  }
  private days(): { today: string; oldest: string; now: number } {
    const now = this.now();
    if (!Number.isSafeInteger(now) || now < 0 || now > 253_402_300_799_999) throw new Error();
    return { today: new Date(now).toISOString().slice(0, 10), oldest: new Date(Math.max(0, now - (DAYS - 1) * DAY)).toISOString().slice(0, 10), now };
  }
  private prune(today: string, oldest: string): void {
    const last = this.db!.prepare('SELECT MAX(day) AS day FROM incident_daily_counts').get() as { day: string | null };
    if (last.day && last.day > today) throw new Error(); // Clock rollback must not silently erase accepted counts.
    this.db!.prepare('DELETE FROM incident_daily_counts WHERE day<?').run(oldest);
  }
  private maintain(): void {
    const { today, oldest } = this.days(); this.privateParent(); this.privateFile();
    this.db!.exec('BEGIN IMMEDIATE');
    try { this.prune(today, oldest); this.db!.exec('COMMIT'); }
    catch (error) { try { this.db!.exec('ROLLBACK'); } catch {} throw error; }
  }
  private schedule(): void {
    const { now } = this.days();
    this.timer = setTimeout(() => {
      try { this.maintain(); this.schedule(); } catch { this.disable(); }
    }, DAY - now % DAY + 1); this.timer.unref();
  }
  private disable(): void {
    if (this.failed) return; this.failed = true;
    if (this.timer) clearTimeout(this.timer);
    try { this.onFailure(); } catch { /* Diagnostics cannot stop the show. */ }
  }
  record(input: Incident): boolean {
    const incident = parseIncident(input);
    if (!incident || this.failed || !this.db) return false;
    try {
      const { today, oldest } = this.days(); this.privateParent(); this.privateFile();
      this.db.exec('BEGIN IMMEDIATE');
      try {
        this.prune(today, oldest);
        const exists = this.db.prepare('SELECT 1 FROM incident_daily_counts WHERE day=? AND app_version=? AND platform=? AND category=?')
          .get(today, incident.appVersion, incident.platform, incident.category);
        if (!exists) {
          const versions = this.db.prepare('SELECT COUNT(DISTINCT app_version) AS total FROM incident_daily_counts').get() as { total: number };
          const known = this.db.prepare('SELECT 1 FROM incident_daily_counts WHERE app_version=? LIMIT 1').get(incident.appVersion);
          const rows = this.db.prepare('SELECT COUNT(*) AS total FROM incident_daily_counts').get() as { total: number };
          if (rows.total >= ROWS || !known && versions.total >= VERSIONS) { this.db.exec('ROLLBACK'); return false; }
        }
        const result = this.db.prepare(`INSERT INTO incident_daily_counts(day,app_version,platform,category,count) VALUES(?,?,?,?,1)
          ON CONFLICT(day,app_version,platform,category) DO UPDATE SET count=count+1 WHERE count<?`)
          .run(today, incident.appVersion, incident.platform, incident.category, COUNT);
        if (result.changes !== 1) { this.db.exec('ROLLBACK'); return false; }
        this.db.exec('COMMIT'); return true;
      } catch (error) { try { this.db.exec('ROLLBACK'); } catch {} throw error; }
    } catch { this.disable(); return false; }
  }
  close(): void {
    if (this.timer) clearTimeout(this.timer); this.timer = undefined; this.failed = true;
    try { this.db?.close(); } finally { this.db = undefined; if (this.fd !== undefined) closeSync(this.fd); this.fd = undefined; }
  }
}

/** Optional setup errors disable only this independent feature; never adopt an unrelated file/schema. */
export function configureIncidentCounts(env: NodeJS.ProcessEnv = process.env, onUnavailable: () => void = () => {}): DailyIncidentCounts | undefined {
  const file = env.TPV_QUEUE_INCIDENT_AGGREGATE_FILE;
  if (file === undefined) return;
  try { return new DailyIncidentCounts(file, Date.now, onUnavailable); }
  catch { try { onUnavailable(); } catch {} return; }
}
