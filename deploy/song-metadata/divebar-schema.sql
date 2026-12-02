-- Apply after schema.sql in the separate song metadata database.
-- Each imported CSV hash has one append-only batch receipt. The writer records UTC.
CREATE TABLE IF NOT EXISTS tpv_sm_divebar_batch (
  content_sha256 BINARY(32) PRIMARY KEY,
  input_count INT UNSIGNED NOT NULL,
  inserted_count INT UNSIGNED NOT NULL,
  updated_count INT UNSIGNED NOT NULL,
  unchanged_count INT UNSIGNED NOT NULL,
  imported_at DATETIME(3) NOT NULL,
  CHECK (input_count > 0),
  CHECK (inserted_count + updated_count + unchanged_count = input_count)
) ENGINE=InnoDB;

-- The writer resolves entity IDs in the divebar-relative-path-v1 namespace.
-- Keep these observations separate from reviewed metadata assertions and public catalogs.
CREATE TABLE IF NOT EXISTS tpv_sm_divebar_observation (
  entity_id BIGINT UNSIGNED PRIMARY KEY,
  entity_kind ENUM('work', 'original_recording', 'release', 'karaoke_version') NOT NULL DEFAULT 'karaoke_version',
  brand VARCHAR(200) NOT NULL,
  dj_code VARCHAR(200),
  artist VARCHAR(500),
  track_name VARCHAR(500),
  date_modified DATE,
  source_path VARCHAR(1024) NOT NULL,
  review VARCHAR(500),
  last_seen_sha256 BINARY(32) NOT NULL,
  INDEX (last_seen_sha256),
  FOREIGN KEY (entity_id, entity_kind) REFERENCES tpv_sm_entity(entity_id, entity_kind),
  FOREIGN KEY (last_seen_sha256) REFERENCES tpv_sm_divebar_batch(content_sha256),
  CHECK (entity_kind = 'karaoke_version'),
  CHECK (CHAR_LENGTH(brand) > 0),
  CHECK (CHAR_LENGTH(source_path) > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;
