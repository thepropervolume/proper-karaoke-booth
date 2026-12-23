-- Optional additive schema for account-associated native notifications.
-- Apply in tpv_booth_accounts, under the existing database backup/migration policy.
CREATE TABLE IF NOT EXISTS booth_push_devices (
    installation_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
    token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
    account_id INT UNSIGNED NOT NULL,
    session_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    account_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    platform ENUM('ios','android') NOT NULL,
    device_token VARCHAR(512) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    favorite_rooms BOOLEAN NOT NULL,
    my_turn BOOLEAN NOT NULL,
    song_requests BOOLEAN NOT NULL DEFAULT FALSE,
    dj_alerts BOOLEAN NOT NULL DEFAULT FALSE,
    updated_at BIGINT UNSIGNED NOT NULL,
    INDEX booth_push_account (account_id),
    INDEX booth_push_session (session_hash),
    FOREIGN KEY (account_id) REFERENCES booth_accounts(id) ON DELETE CASCADE,
    FOREIGN KEY (session_hash) REFERENCES booth_account_sessions(token_hash) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4;

CREATE TABLE IF NOT EXISTS booth_push_receipts (
    installation_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    event_key CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    kind ENUM('favorite-room','my-turn','offer-received','offer-accepted','offer-declined','dj-alert','system') NOT NULL,
    expires_at BIGINT UNSIGNED NOT NULL,
    PRIMARY KEY (installation_hash,event_key),
    INDEX booth_push_receipt_expiry (expires_at),
    FOREIGN KEY (installation_hash) REFERENCES booth_push_devices(installation_hash) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4;

-- Upgrade existing installations without interpreting old consent as permission for new alerts.
SET @tpv_push_song_requests = IF(EXISTS (SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='booth_push_devices' AND COLUMN_NAME='song_requests'),
    'SELECT 1', 'ALTER TABLE booth_push_devices ADD COLUMN song_requests BOOLEAN NOT NULL DEFAULT FALSE');
PREPARE tpv_push_schema FROM @tpv_push_song_requests;
EXECUTE tpv_push_schema;
DEALLOCATE PREPARE tpv_push_schema;
SET @tpv_push_dj_alerts = IF(EXISTS (SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='booth_push_devices' AND COLUMN_NAME='dj_alerts'),
    'SELECT 1', 'ALTER TABLE booth_push_devices ADD COLUMN dj_alerts BOOLEAN NOT NULL DEFAULT FALSE');
PREPARE tpv_push_schema FROM @tpv_push_dj_alerts;
EXECUTE tpv_push_schema;
DEALLOCATE PREPARE tpv_push_schema;
ALTER TABLE booth_push_receipts MODIFY kind ENUM('favorite-room','my-turn','offer-received','offer-accepted','offer-declined','dj-alert','system') NOT NULL;
