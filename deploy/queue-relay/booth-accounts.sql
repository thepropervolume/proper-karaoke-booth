-- Apply as the database administrator to the dedicated tpv_booth_accounts schema.
-- The account runtime receives SELECT, INSERT, UPDATE and DELETE only.
CREATE TABLE IF NOT EXISTS booth_accounts (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    email VARCHAR(254) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
    name VARCHAR(60) NOT NULL,
    password_hash VARCHAR(164) CHARACTER SET ascii COLLATE ascii_bin NOT NULL
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4;

-- Custom usernames are canonical lowercase handles, unique across accounts.
-- Without a row, the required sign-in username is the account's existing email.
CREATE TABLE IF NOT EXISTS booth_account_usernames (
    account_id INT UNSIGNED NOT NULL PRIMARY KEY,
    username VARCHAR(30) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
    FOREIGN KEY (account_id) REFERENCES booth_accounts(id) ON DELETE CASCADE,
    CHECK (username REGEXP '^[a-z0-9][a-z0-9._-]{1,28}[a-z0-9]$')
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4;

CREATE TABLE IF NOT EXISTS booth_account_links (
    token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
    email VARCHAR(254) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    kind ENUM('register','signin','reset') NOT NULL,
    name VARCHAR(60),
    password_hash VARCHAR(164) CHARACTER SET ascii COLLATE ascii_bin,
    account_id INT UNSIGNED,
    expires_at BIGINT UNSIGNED NOT NULL,
    INDEX booth_link_expiry (expires_at),
    INDEX booth_link_email (email),
    FOREIGN KEY (account_id) REFERENCES booth_accounts(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4;

CREATE TABLE IF NOT EXISTS booth_account_sessions (
    token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
    account_id INT UNSIGNED NOT NULL,
    expires_at BIGINT UNSIGNED NOT NULL,
    INDEX booth_session_expiry (expires_at),
    FOREIGN KEY (account_id) REFERENCES booth_accounts(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4;-- Optional profile fields are owner-scoped and removed with the account.
CREATE TABLE IF NOT EXISTS booth_account_profiles (
    account_id INT UNSIGNED NOT NULL PRIMARY KEY,
    pronouns VARCHAR(32) NOT NULL,
    bio VARCHAR(160) NOT NULL,
    avatar MEDIUMTEXT CHARACTER SET ascii COLLATE ascii_bin,
    FOREIGN KEY (account_id) REFERENCES booth_accounts(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4;

-- Songbook and publication state are private account data. An account deletion
-- also removes its public slug and recent idempotency receipts.
CREATE TABLE IF NOT EXISTS booth_account_songbooks (
    account_id INT UNSIGNED NOT NULL PRIMARY KEY,
    revision INT UNSIGNED NOT NULL,
    data_json MEDIUMTEXT NOT NULL,
    public_slug CHAR(43) CHARACTER SET ascii COLLATE ascii_bin UNIQUE,
    operations_json TEXT CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    FOREIGN KEY (account_id) REFERENCES booth_accounts(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4;

-- Retire the old provider data field without changing account revisions,
-- idempotency receipts, visibility, or the rest of the private Songbook.
-- This content-only migration is safe to rerun. Invalid JSON is left intact
-- for recovery rather than replaced with an empty account Songbook.
UPDATE booth_account_songbooks
SET data_json=JSON_SET(data_json,'$.spotifyArtists',JSON_ARRAY())
WHERE CASE WHEN JSON_VALID(data_json) THEN
    JSON_CONTAINS_PATH(data_json,'one','$.spotifyArtists') AND
    NOT (JSON_TYPE(JSON_EXTRACT(data_json,'$.spotifyArtists'))='ARRAY' AND
         JSON_LENGTH(JSON_EXTRACT(data_json,'$.spotifyArtists'))=0)
    ELSE FALSE END;

-- Optional, separate public-profile moderation. Private Songbook access does not require these tables.
CREATE TABLE IF NOT EXISTS booth_public_profile_reviews (
    account_id INT UNSIGNED NOT NULL PRIMARY KEY,
    consent_version VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin,
    approved_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin,
    suspended BOOLEAN NOT NULL DEFAULT FALSE,
    FOREIGN KEY (account_id) REFERENCES booth_accounts(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4;
CREATE TABLE IF NOT EXISTS booth_public_profile_blocks (
    actor_id INT UNSIGNED NOT NULL,
    subject_id INT UNSIGNED NOT NULL,
    block_id CHAR(43) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
    display_name VARCHAR(60) NOT NULL,
    PRIMARY KEY (actor_id,subject_id),
    INDEX booth_public_block_subject (subject_id,actor_id),
    FOREIGN KEY (actor_id) REFERENCES booth_accounts(id) ON DELETE CASCADE,
    FOREIGN KEY (subject_id) REFERENCES booth_accounts(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4;
CREATE TABLE IF NOT EXISTS booth_public_profile_reports (
    reporter_id INT UNSIGNED NOT NULL,
    request_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    report_id CHAR(43) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
    subject_id INT UNSIGNED NOT NULL,
    slug CHAR(43) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    content_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    fingerprint CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    reason ENUM('harassment','threats','inappropriate','spam','other') NOT NULL,
    details VARCHAR(1000) NOT NULL,
    snapshot_json MEDIUMTEXT NOT NULL,
    created_at BIGINT UNSIGNED NOT NULL,
    resolved_at BIGINT UNSIGNED,
    PRIMARY KEY (reporter_id,request_id),
    INDEX booth_public_report_subject (subject_id),
    INDEX booth_public_report_open (resolved_at,report_id),
    FOREIGN KEY (reporter_id) REFERENCES booth_accounts(id) ON DELETE CASCADE,
    FOREIGN KEY (subject_id) REFERENCES booth_accounts(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4;
