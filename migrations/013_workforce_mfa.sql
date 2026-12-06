ALTER TABLE workforce_users
  ADD COLUMN IF NOT EXISTS mfa_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS mfa_secret_encrypted TEXT,
  ADD COLUMN IF NOT EXISTS mfa_pending_secret_encrypted TEXT,
  ADD COLUMN IF NOT EXISTS mfa_pending_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS mfa_recovery_code_hashes TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS mfa_enabled_at TIMESTAMPTZ;

COMMENT ON COLUMN workforce_users.mfa_secret_encrypted IS 'AES-256-GCM encrypted TOTP secret; key is held only in the API secret environment.';
COMMENT ON COLUMN workforce_users.mfa_pending_secret_encrypted IS 'Temporary encrypted TOTP secret awaiting first-code verification.';
COMMENT ON COLUMN workforce_users.mfa_pending_expires_at IS 'Expiry time for the pending MFA enrollment secret.';
COMMENT ON COLUMN workforce_users.mfa_recovery_code_hashes IS 'SHA-256 hashes of one-time recovery codes; plaintext is shown only once.';
