-- Apply only to the separate song metadata database with MySQL 8.0.19 or later.
CREATE TABLE IF NOT EXISTS tpv_sm_version (
  id TINYINT UNSIGNED PRIMARY KEY CHECK (id = 1),
  version INT UNSIGNED NOT NULL
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS tpv_sm_source (
  source_key VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  display_name VARCHAR(200) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS tpv_sm_entity (
  entity_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  entity_kind ENUM('work', 'original_recording', 'release', 'karaoke_version') NOT NULL,
  identity_namespace VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  identity_value VARCHAR(200) COLLATE utf8mb4_0900_bin NOT NULL,
  UNIQUE (entity_kind, identity_namespace, identity_value),
  UNIQUE (entity_id, entity_kind)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS tpv_sm_seed_run (
  run_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  source_key VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  source_revision BIGINT UNSIGNED NOT NULL,
  source_record_count INT UNSIGNED NOT NULL,
  seeded_count INT UNSIGNED NOT NULL,
  content_sha256 BINARY(32) NOT NULL,
  observed_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  source_last_success_ms BIGINT UNSIGNED,
  UNIQUE (source_key, source_revision),
  FOREIGN KEY (source_key) REFERENCES tpv_sm_source(source_key),
  CHECK (seeded_count BETWEEN 1 AND source_record_count)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS tpv_sm_karaoke_nerds (
  entity_id BIGINT UNSIGNED PRIMARY KEY,
  entity_kind ENUM('work', 'original_recording', 'release', 'karaoke_version') NOT NULL DEFAULT 'karaoke_version',
  last_seen_run BIGINT UNSIGNED NOT NULL,
  karaoke_nerds_id BIGINT NOT NULL,
  title VARCHAR(500) NOT NULL,
  artist_credit VARCHAR(500) NOT NULL,
  brand_code VARCHAR(200) NOT NULL,
  INDEX (last_seen_run),
  INDEX (karaoke_nerds_id),
  FOREIGN KEY (entity_id, entity_kind) REFERENCES tpv_sm_entity(entity_id, entity_kind),
  FOREIGN KEY (last_seen_run) REFERENCES tpv_sm_seed_run(run_id),
  CHECK (entity_kind = 'karaoke_version')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS tpv_sm_relationship (
  subject_id BIGINT UNSIGNED NOT NULL,
  subject_kind ENUM('work', 'original_recording', 'release', 'karaoke_version') NOT NULL,
  relation ENUM('performance_of', 'edition_on', 'based_on_recording') NOT NULL,
  object_id BIGINT UNSIGNED NOT NULL,
  object_kind ENUM('work', 'original_recording', 'release', 'karaoke_version') NOT NULL,
  source_key VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  evidence_ref VARCHAR(400) COLLATE utf8mb4_0900_bin NOT NULL,
  confidence TINYINT UNSIGNED NOT NULL CHECK (confidence <= 100),
  decision ENUM('candidate', 'confirmed', 'rejected') NOT NULL,
  observed_at DATETIME(3) NOT NULL,
  reuse_scope ENUM('unknown', 'internal', 'restricted', 'publishable') NOT NULL DEFAULT 'unknown',
  rights_ref VARCHAR(400),
  PRIMARY KEY (subject_id, relation, object_id, source_key, evidence_ref),
  FOREIGN KEY (subject_id, subject_kind) REFERENCES tpv_sm_entity(entity_id, entity_kind),
  FOREIGN KEY (object_id, object_kind) REFERENCES tpv_sm_entity(entity_id, entity_kind),
  FOREIGN KEY (source_key) REFERENCES tpv_sm_source(source_key),
  CHECK (reuse_scope <> 'publishable' OR (rights_ref IS NOT NULL AND CHAR_LENGTH(TRIM(rights_ref)) > 0)),
  CHECK (
    (relation = 'performance_of' AND subject_kind IN ('original_recording', 'karaoke_version') AND object_kind = 'work')
    OR (relation = 'edition_on' AND subject_kind IN ('original_recording', 'karaoke_version') AND object_kind = 'release')
    OR (relation = 'based_on_recording' AND subject_kind = 'karaoke_version' AND object_kind = 'original_recording')
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS tpv_sm_assertion (
  entity_id BIGINT UNSIGNED NOT NULL,
  source_key VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  field_name ENUM(
    'title', 'artist_credit', 'featured_artists', 'release_date', 'album', 'label', 'credits',
    'language', 'duration_seconds', 'isrc', 'iswc', 'producer_track_code', 'arrangement',
    'bpm', 'tempo_range', 'keys', 'genre', 'style', 'mood', 'vocalist_type',
    'explicit_status', 'maturity', 'singer_count'
  ) NOT NULL,
  assertion_key VARCHAR(128) COLLATE utf8mb4_0900_bin NOT NULL,
  value_json JSON NOT NULL,
  normalized_genre VARCHAR(96) CHARACTER SET ascii COLLATE ascii_bin,
  evidence_ref VARCHAR(400) NOT NULL,
  confidence TINYINT UNSIGNED NOT NULL CHECK (confidence <= 100),
  decision ENUM('observed', 'accepted', 'rejected') NOT NULL DEFAULT 'observed',
  observed_at DATETIME(3) NOT NULL,
  reuse_scope ENUM('unknown', 'internal', 'restricted', 'publishable') NOT NULL DEFAULT 'unknown',
  rights_ref VARCHAR(400),
  rights_until DATETIME(3),
  PRIMARY KEY (entity_id, source_key, field_name, assertion_key),
  INDEX (field_name, decision, reuse_scope, normalized_genre, entity_id),
  FOREIGN KEY (entity_id) REFERENCES tpv_sm_entity(entity_id),
  FOREIGN KEY (source_key) REFERENCES tpv_sm_source(source_key),
  CHECK (reuse_scope <> 'publishable' OR (rights_ref IS NOT NULL AND CHAR_LENGTH(TRIM(rights_ref)) > 0)),
  CHECK (normalized_genre IS NULL OR (field_name = 'genre'
    AND REGEXP_LIKE(normalized_genre, '^[a-z0-9]+(-[a-z0-9]+)*$', 'c'))),
  CHECK (field_name <> 'explicit_status' OR (JSON_TYPE(value_json) = 'STRING'
    AND JSON_UNQUOTE(value_json) COLLATE utf8mb4_bin IN ('explicit', 'clean', 'unknown'))),
  CHECK (field_name <> 'maturity' OR (JSON_TYPE(value_json) = 'INTEGER'
    AND CAST(JSON_UNQUOTE(value_json) AS SIGNED) BETWEEN 1 AND 5)),
  CHECK (field_name <> 'singer_count' OR (JSON_TYPE(value_json) = 'INTEGER'
    AND CAST(JSON_UNQUOTE(value_json) AS SIGNED) >= 1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Scoped reference only. Lyric text, including time-synced words, is outside this database.
CREATE TABLE IF NOT EXISTS tpv_sm_lyrics_reference (
  entity_id BIGINT UNSIGNED NOT NULL,
  source_key VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  reference_id VARCHAR(200) COLLATE utf8mb4_0900_bin NOT NULL,
  form ENUM('plain', 'line_synced', 'word_synced') NOT NULL,
  language VARCHAR(32),
  observed_at DATETIME(3) NOT NULL,
  rights_ref VARCHAR(400) NOT NULL CHECK (CHAR_LENGTH(TRIM(rights_ref)) > 0),
  territory VARCHAR(32) NOT NULL CHECK (CHAR_LENGTH(TRIM(territory)) > 0),
  rights_until DATETIME(3),
  PRIMARY KEY (entity_id, source_key, reference_id, form, territory),
  FOREIGN KEY (entity_id) REFERENCES tpv_sm_entity(entity_id),
  FOREIGN KEY (source_key) REFERENCES tpv_sm_source(source_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

INSERT INTO tpv_sm_source (source_key, display_name) VALUES ('karaoke-nerds', 'Karaoke Nerds community catalog')
ON DUPLICATE KEY UPDATE source_key = tpv_sm_source.source_key;
INSERT INTO tpv_sm_version (id, version) VALUES (1, 1)
ON DUPLICATE KEY UPDATE id = tpv_sm_version.id;
