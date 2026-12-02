/** Explicit server-side operator commands. Credentials are read from private files, never argv. */
import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { createPool, type PoolOptions } from 'mysql2/promise';
import { planMissingBrandNames } from '../src/catalog/karaokenerds-public-client';
import { fetchCommunity, validateCommunityUrl } from '../src/catalog/karaokenerds';
import { initializeMySqlCatalog, MySqlCommunityCatalogStore, parseCatalogRefreshGate } from '../src/catalog/karaokenerds-mysql';

function privateFile(name: string, maxBytes: number): string {
  const file = process.env[name];
  if (!file || !isAbsolute(file) || /[\x00-\x1f\x7f]/.test(file)) throw new Error('Invalid private configuration.');
  const info = lstatSync(file);
  if (!info.isFile() || info.isSymbolicLink() || info.size < 1 || info.size > maxBytes || (process.platform !== 'win32' && (info.mode & 0o077) !== 0))
    throw new Error('Invalid private configuration.');
  return readFileSync(file, 'utf8');
}

function reviewedProducerManifest(): unknown {
  const expected = process.env.TPV_KN_PRODUCER_CODE_MANIFEST_SHA256;
  const path = process.env.TPV_KN_PRODUCER_CODE_MANIFEST_FILE;
  const limit = 256 * 1024;
  if (!expected || !/^[a-f0-9]{64}$/.test(expected) || !path || !isAbsolute(path) || /[\x00-\x1f\x7f]/.test(path))
    throw new Error('Require a private producer code manifest and its reviewed SHA-256.');
  const before = lstatSync(path);
  if (!before.isFile() || before.size < 1 || before.size > limit ||
      (process.platform !== 'win32' && (before.mode & 0o077) !== 0)) throw new Error('Invalid private manifest.');
  const file = openSync(path, constants.O_RDONLY | (process.platform === 'win32' ? 0 : constants.O_NOFOLLOW | constants.O_NONBLOCK));
  try {
    const opened = fstatSync(file);
    if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino || opened.size !== before.size ||
        (process.platform !== 'win32' && (opened.mode & 0o077) !== 0)) throw new Error('Private manifest changed.');
    const data = Buffer.alloc(opened.size + 1);
    let size = 0;
    while (size < data.length) {
      const length = readSync(file, data, size, data.length - size, null);
      if (length === 0) break;
      size += length;
    }
    const bytes = data.subarray(0, size);
    if (size !== opened.size || createHash('sha256').update(bytes).digest('hex') !== expected)
      throw new Error('Private manifest differs from the reviewed file.');
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as unknown;
  } finally { closeSync(file); }
}

function mysqlConfig(): PoolOptions {
  const socketPath = process.env.TPV_KN_MYSQL_SOCKET, host = process.env.TPV_KN_MYSQL_HOST ?? '127.0.0.1';
  const database = process.env.TPV_KN_MYSQL_DATABASE, user = process.env.TPV_KN_MYSQL_USER;
  const rawPort = process.env.TPV_KN_MYSQL_PORT ?? '3306', port = Number(rawPort);
  if (!database || !/^[A-Za-z0-9_]{1,64}$/.test(database) || !user || !/^[A-Za-z0-9_.-]{1,64}$/.test(user) ||
      !/^\d{1,5}$/.test(rawPort) || !Number.isInteger(port) || port < 1 || port > 65535 ||
      (socketPath ? !isAbsolute(socketPath) : !['127.0.0.1', '::1', 'localhost'].includes(host)))
    throw new Error('Invalid private configuration.');
  const password = process.env.TPV_KN_MYSQL_PASSWORD_FILE ? privateFile('TPV_KN_MYSQL_PASSWORD_FILE', 4096).replace(/\r?\n$/, '') : '';
  return { ...(socketPath ? { socketPath } : { host, port }), database, user, password, connectionLimit: 3,
    supportBigNumbers: true, bigNumberStrings: true, multipleStatements: false, connectTimeout: 10_000 };
}

async function main(): Promise<void> {
  const operation = process.argv[2];
  if (process.argv.length !== 3 || !['initialize', 'import', 'seed-readonly', 'status', 'refresh', 'recover-refresh', 'plan-brand-names', 'apply-brand-names', 'plan-producer-codes', 'apply-producer-codes'].includes(operation)) throw new Error('Invalid operation.');
  if (operation === 'seed-readonly' && process.env.TPV_KN_REFRESH_DISABLED !== 'yes') throw new Error('Read-only snapshot seeding requires disabled refresh.');
  const manifest = operation === 'plan-producer-codes' || operation === 'apply-producer-codes' ? reviewedProducerManifest() : undefined;
  const pool = createPool(mysqlConfig());
  try {
    if (operation === 'initialize') {
      await initializeMySqlCatalog(pool);
      console.log(JSON.stringify({ status: 'initialized' }));
    } else {
      const store = new MySqlCommunityCatalogStore(pool);
      if (operation === 'seed-readonly') {
        const raw = JSON.parse(privateFile('TPV_KN_RAW_SNAPSHOT_FILE', 128 * 1024 * 1024)) as unknown;
        await store.seedReadOnlyCatalog(raw);
        console.log(JSON.stringify({ status: 'seeded-readonly', refreshEnabled: false }));
      } else if (operation === 'import') {
        if (process.env.TPV_KN_LEGACY_UPDATER_STOPPED !== 'yes') throw new Error('Stop the legacy updater first.');
        const exported = JSON.parse(privateFile('TPV_KN_SQLITE_EXPORT_FILE', 128 * 1024 * 1024)) as unknown;
        await store.importCatalog(exported);
        console.log(JSON.stringify({ status: 'imported' }));
      } else if (operation === 'plan-brand-names') {
        const snapshot = await store.searchSnapshot();
        const plan = await planMissingBrandNames(snapshot.catalog, snapshot.brandMappings);
        console.log(JSON.stringify({ version: 1, revision: snapshot.revision, ...plan }));
      } else if (operation === 'apply-brand-names') {
        const plan = JSON.parse(privateFile('TPV_KN_BRAND_MAPPING_FILE', 256 * 1024)) as Record<string, unknown>;
        const snapshot = await store.searchSnapshot();
        if (plan.version !== 1 || plan.revision !== snapshot.revision || !Array.isArray(plan.mappings) || plan.mappings.length > 250)
          throw new Error('Invalid or stale catalog brand plan.');
        const codes = new Map<string, number>();
        for (const track of snapshot.catalog.Items) codes.set(track.Brand, (codes.get(track.Brand) ?? 0) + 1);
        const slugs = new Set(snapshot.brandMappings.map(item => item.slug.toLowerCase()));
        const seen = new Set(snapshot.brandMappings.map(item => item.upstreamBrand.toLowerCase()));
        for (const mapping of plan.mappings) {
          if (!mapping || typeof mapping.slug !== 'string' || typeof mapping.name !== 'string' || typeof mapping.upstreamBrand !== 'string' ||
              !mapping.slug || mapping.slug.length > 200 || /[\/\\?#%\x00-\x1f\x7f]/.test(mapping.slug) || ['.', '..'].includes(mapping.slug) ||
              !mapping.name.trim() || mapping.name.length > 200 || /[<>\x00-\x1f\x7f]/.test(mapping.name) ||
              !codes.has(mapping.upstreamBrand) || !Number.isSafeInteger(mapping.matchedVideos) || mapping.matchedVideos < 1 ||
              (mapping.matchedVideos === 1 && (mapping.unmatchedVideos !== 0 || codes.get(mapping.upstreamBrand) !== 1)) ||
              slugs.has(mapping.slug.toLowerCase()) || seen.has(mapping.upstreamBrand.toLowerCase()))
            throw new Error('Invalid or conflicting catalog brand mapping.');
          slugs.add(mapping.slug.toLowerCase()); seen.add(mapping.upstreamBrand.toLowerCase());
        }
        await store.saveBrandNames(plan.mappings, snapshot.revision);
        console.log(JSON.stringify({ status: 'brand-names-saved', count: plan.mappings.length }));
      } else if (operation === 'plan-producer-codes' || operation === 'apply-producer-codes') {
        console.log(JSON.stringify(await store.reviewedProducerCodes(manifest, operation === 'apply-producer-codes')));
      } else if (operation === 'status') {
        const data = await store.read();
        console.log(JSON.stringify({ status: data ? 'available' : 'not-initialized', records: data?.Items.length ?? 0, ...await store.status() }));
      } else if (operation === 'recover-refresh') {
        if (process.env.TPV_KN_CONFIRMED_UPDATER_STOPPED !== 'yes') throw new Error('Stop the interrupted updater first.');
        console.log(JSON.stringify({ status: 'recovered', ...await store.recoverInterruptedRefresh() }));
      } else {
        if (process.env.TPV_KN_SINGLE_UPDATER_CONFIRMED !== 'yes') throw new Error('Single updater must be confirmed.');
        const endpoint = privateFile('TPV_KN_UPSTREAM_URL_FILE', 16_384).trim();
        validateCommunityUrl(endpoint);
        const handoff = process.env.TPV_KN_REFRESH_GATE_FILE === undefined ? undefined
          : parseCatalogRefreshGate(JSON.parse(privateFile('TPV_KN_REFRESH_GATE_FILE', 1024)));
        const response = await store.refresh(() => fetchCommunity(endpoint), handoff);
        console.log(JSON.stringify(response));
        if (response.status === 'failed' || response.status === 'not-initialized' || response.status === 'recovery-required') process.exitCode = 1;
      }
    }
  } finally { await pool.end(); }
}

main().catch(() => { console.error('Catalog operation failed; check private configuration, database permissions and updater state.'); process.exitCode = 1; });
