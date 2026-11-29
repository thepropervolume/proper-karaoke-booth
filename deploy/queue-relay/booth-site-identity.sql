-- Apply to tpv_booth_accounts as its database administrator before enabling site federation.
CREATE TABLE IF NOT EXISTS booth_site_identities (
    site_subject VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
    account_id INT UNSIGNED NOT NULL UNIQUE,
    FOREIGN KEY (account_id) REFERENCES booth_accounts(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4;

CREATE TABLE IF NOT EXISTS booth_site_codes (
    nonce_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
    expires_at BIGINT UNSIGNED NOT NULL,
    INDEX booth_site_code_expiry (expires_at)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4;
