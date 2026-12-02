-- Apply after schema.sql and divebar-schema.sql in the private song metadata database.
CREATE TABLE IF NOT EXISTS tpv_sm_divebar_crosswalk_batch (
  plan_sha256 BINARY(32) PRIMARY KEY,
  divebar_sha256 BINARY(32) NOT NULL,
  karaoke_nerds_run_id BIGINT UNSIGNED NOT NULL,
  planner_version SMALLINT UNSIGNED NOT NULL,
  divebar_rows INT UNSIGNED NOT NULL,
  karaoke_nerds_rows INT UNSIGNED NOT NULL,
  eligible_divebar INT UNSIGNED NOT NULL,
  unmatched_divebar INT UNSIGNED NOT NULL,
  candidate_count INT UNSIGNED NOT NULL,
  ambiguous_count INT UNSIGNED NOT NULL,
  verified_brand_sha256 BINARY(32),
  verified_brand_rows SMALLINT UNSIGNED,
  created_at DATETIME(3) NOT NULL,
  FOREIGN KEY (divebar_sha256) REFERENCES tpv_sm_divebar_batch(content_sha256),
  FOREIGN KEY (karaoke_nerds_run_id) REFERENCES tpv_sm_seed_run(run_id),
  CHECK (planner_version > 0),
  CHECK (eligible_divebar <= divebar_rows),
  CHECK (unmatched_divebar <= eligible_divebar),
  CHECK (ambiguous_count <= candidate_count),
  CHECK ((verified_brand_sha256 IS NULL) = (verified_brand_rows IS NULL)),
  CHECK (verified_brand_rows <= 2000)
) ENGINE=InnoDB;

-- A private review queue. Neither state asserts equivalence or authorizes playback.
CREATE TABLE IF NOT EXISTS tpv_sm_divebar_crosswalk (
  plan_sha256 BINARY(32) NOT NULL,
  divebar_entity_id BIGINT UNSIGNED NOT NULL,
  karaoke_nerds_entity_id BIGINT UNSIGNED NOT NULL,
  state ENUM('candidate', 'ambiguous') NOT NULL,
  ambiguity_flags TINYINT UNSIGNED NOT NULL,
  PRIMARY KEY (plan_sha256, divebar_entity_id, karaoke_nerds_entity_id),
  FOREIGN KEY (plan_sha256) REFERENCES tpv_sm_divebar_crosswalk_batch(plan_sha256),
  FOREIGN KEY (divebar_entity_id) REFERENCES tpv_sm_divebar_observation(entity_id),
  FOREIGN KEY (karaoke_nerds_entity_id) REFERENCES tpv_sm_karaoke_nerds(entity_id),
  CHECK (divebar_entity_id <> karaoke_nerds_entity_id),
  CHECK (ambiguity_flags <= 31),
  CHECK ((state = 'candidate' AND ambiguity_flags = 0) OR (state = 'ambiguous' AND ambiguity_flags > 0))
) ENGINE=InnoDB;
