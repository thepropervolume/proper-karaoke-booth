// Generate a reviewable MySQL 8 migration. This command never connects to a database.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../src/domain/karaoke-brands.v1.json', import.meta.url));
const catalog = JSON.parse(source.toString('utf8'));
// Ignore checkout line endings and indentation when identifying the seed.
const hash = createHash('sha256').update(JSON.stringify(catalog)).digest('hex');
const key = value => value.normalize('NFKC').toLowerCase().replace(/[^a-z0-9]/g, '');
const owner = new Map();
const code = /^[A-Z][A-Z0-9]{0,19}$/;
const text = value => typeof value === 'string' && value.length <= 200 && !!value.trim() && !/[\u0000-\u001f\u007f]/u.test(value);
const utf8 = value => `CONVERT(X'${Buffer.from(value).toString('hex')}' USING utf8mb4)`;
if (catalog.version !== 1 || !Array.isArray(catalog.brands) || catalog.brands.length === 0 || catalog.brands.length > 500)
  throw new Error('Unsupported brand catalog version or size.');
const codes = new Set();
for (const brand of catalog.brands) {
  if (!code.test(brand.code) || codes.has(brand.code) || !text(brand.name) || !Array.isArray(brand.aliases) ||
      brand.aliases.length > 50 || !brand.aliases.every(text)) throw new Error('Invalid karaoke brand record.');
  if (brand.website !== undefined) {
    const url = new URL(brand.website);
    if (url.protocol !== 'https:' || url.username || url.password || !text(brand.website)) throw new Error('Invalid karaoke brand website.');
  }
  if (brand.integration !== undefined && !['community', 'catalog', 'playback'].includes(brand.integration))
    throw new Error('Unknown karaoke brand integration mode.');
  codes.add(brand.code);
  for (const alias of [brand.code, brand.name, ...brand.aliases]) {
    const normalized = key(alias), existing = owner.get(normalized);
    if (!normalized || existing && existing !== brand.code) throw new Error('Ambiguous brand alias.');
    owner.set(normalized, brand.code);
  }
}

const rows = catalog.brands.map(brand =>
  `  (1, '${brand.code}', ${utf8(brand.name)}, ${utf8(JSON.stringify(brand.aliases))}, ${brand.website ? utf8(brand.website) : 'NULL'}, ${brand.integration ? 1 : 0}, '${brand.integration ?? 'none'}')`).join(',\n');
process.stdout.write(`-- KaraBooth shared brand catalog v1. Source SHA-256: ${hash}
-- Apply only in the dedicated brand metadata database.
CREATE TABLE IF NOT EXISTS tpv_brand_catalog_revisions (
  revision SMALLINT UNSIGNED PRIMARY KEY,
  source_sha256 CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS tpv_brand_catalog (
  revision SMALLINT UNSIGNED NOT NULL,
  code VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  display_name VARCHAR(200) CHARACTER SET utf8mb4 NOT NULL,
  aliases JSON NOT NULL,
  website VARCHAR(200) CHARACTER SET utf8mb4 NULL,
  integrated BOOLEAN NOT NULL,
  integration ENUM('none','community','catalog','playback') NOT NULL,
  CHECK (integrated = (integration <> 'none')),
  PRIMARY KEY (revision, code),
  FOREIGN KEY (revision) REFERENCES tpv_brand_catalog_revisions (revision),
  CHECK (JSON_TYPE(aliases) = 'ARRAY')
) ENGINE=InnoDB;
START TRANSACTION;
INSERT INTO tpv_brand_catalog_revisions (revision, source_sha256) VALUES (1, '${hash}');
INSERT INTO tpv_brand_catalog (revision, code, display_name, aliases, website, integrated, integration) VALUES
${rows};
COMMIT;
`);
