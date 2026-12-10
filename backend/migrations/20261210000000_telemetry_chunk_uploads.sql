-- Resumable, bounded Android telemetry uploads.
-- Chunks are temporary until the complete ordered sample stream is verified and
-- atomically assembled into telemetry_assets, which remains the scoring source.

CREATE TABLE IF NOT EXISTS public.telemetry_upload_chunks (
  trip_id UUID NOT NULL REFERENCES public.trips(id) ON DELETE CASCADE,
  chunk_index INTEGER NOT NULL CHECK (chunk_index >= 0 AND chunk_index < 300),
  chunk_count INTEGER NOT NULL CHECK (chunk_count BETWEEN 1 AND 300),
  total_sample_count INTEGER NOT NULL CHECK (total_sample_count BETWEEN 10 AND 250000),
  chunk_sample_count INTEGER NOT NULL CHECK (chunk_sample_count BETWEEN 1 AND 5000),
  first_timestamp BIGINT NOT NULL,
  last_timestamp BIGINT NOT NULL,
  checksum_sha256 TEXT NOT NULL CHECK (checksum_sha256 ~ '^[a-f0-9]{64}$'),
  payload_bytes BYTEA NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (trip_id, chunk_index),
  CHECK (chunk_index < chunk_count),
  CHECK (last_timestamp >= first_timestamp)
);

CREATE INDEX IF NOT EXISTS idx_telemetry_upload_chunks_created
  ON public.telemetry_upload_chunks(created_at);

-- Signed status requests must be nonce-protected even before an account has
-- been linked; a null Android user means only that no active mapping exists.
ALTER TABLE public.web_link_nonces
  ALTER COLUMN android_user_id DROP NOT NULL;
