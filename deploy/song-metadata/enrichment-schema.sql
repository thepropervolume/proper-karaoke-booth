-- Privately recorded enrichment batches and original-recording popularity.
CREATE TABLE IF NOT EXISTS tpv_sm_enrichment_batch (
  content_sha256 BINARY(32) PRIMARY KEY,
  source_key VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  source_revision BIGINT UNSIGNED NOT NULL,
  dataset VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  observed_at DATETIME(3) NOT NULL,
  imported_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  covered_versions INT UNSIGNED NOT NULL,
  candidate_versions INT UNSIGNED NOT NULL,
  ambiguous_versions INT UNSIGNED NOT NULL,
  recording_count INT UNSIGNED NOT NULL,
  FOREIGN KEY (source_key) REFERENCES tpv_sm_source(source_key),
  CHECK (candidate_versions + ambiguous_versions <= covered_versions)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS tpv_sm_recording_popularity (
  entity_id BIGINT UNSIGNED NOT NULL,
  entity_kind ENUM('work', 'original_recording', 'release', 'karaoke_version') NOT NULL DEFAULT 'original_recording',
  source_key VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  observed_at DATETIME(3) NOT NULL,
  listens BIGINT UNSIGNED NOT NULL,
  listeners BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (entity_id, source_key, observed_at),
  FOREIGN KEY (entity_id, entity_kind) REFERENCES tpv_sm_entity(entity_id, entity_kind),
  FOREIGN KEY (source_key) REFERENCES tpv_sm_source(source_key),
  CHECK (entity_kind = 'original_recording'),
  CHECK (source_key = 'listenbrainz'),
  CHECK (listeners <= listens)
) ENGINE=InnoDB;
