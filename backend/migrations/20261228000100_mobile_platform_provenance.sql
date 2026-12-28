-- CrediSafe iOS 1.0 platform provenance.
-- Additive only: all existing sessions and trips remain Android by default.
ALTER TABLE auth_refresh_sessions
  ADD COLUMN IF NOT EXISTS platform text NOT NULL DEFAULT 'ANDROID';

ALTER TABLE trips
  ADD COLUMN IF NOT EXISTS source_platform text NOT NULL DEFAULT 'ANDROID';

DO $$
BEGIN
  ALTER TABLE auth_refresh_sessions
    ADD CONSTRAINT auth_refresh_sessions_platform_check
    CHECK (platform IN ('ANDROID', 'IOS'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE trips
    ADD CONSTRAINT trips_source_platform_check
    CHECK (source_platform IN ('ANDROID', 'IOS'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE INDEX IF NOT EXISTS idx_trips_platform_user_ended
  ON trips (source_platform, user_id, ended_at DESC);

COMMENT ON COLUMN auth_refresh_sessions.platform IS
  'Trusted platform recorded at session creation; legacy sessions default to ANDROID.';
COMMENT ON COLUMN trips.source_platform IS
  'Trusted platform copied from the authenticated session, never from client trip payload.';
