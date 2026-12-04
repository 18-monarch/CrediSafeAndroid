-- Unified website companion bridge. Additive and non-destructive.
-- Android users, trip decisions and XP/reward ledgers remain authoritative.

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS city TEXT;

ALTER TABLE public.vehicles
  ADD COLUMN IF NOT EXISTS external_vehicle_id UUID,
  ADD COLUMN IF NOT EXISTS registration_number TEXT,
  ADD COLUMN IF NOT EXISTS make_model TEXT,
  ADD COLUMN IF NOT EXISTS vehicle_type TEXT NOT NULL DEFAULT 'other',
  ADD COLUMN IF NOT EXISTS is_primary BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS verification_status TEXT NOT NULL DEFAULT 'UNVERIFIED',
  ADD COLUMN IF NOT EXISTS source_platform TEXT NOT NULL DEFAULT 'ANDROID';

CREATE UNIQUE INDEX IF NOT EXISTS idx_vehicles_user_external_unique
  ON public.vehicles(user_id, external_vehicle_id)
  WHERE external_vehicle_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_vehicles_user_primary
  ON public.vehicles(user_id, is_primary);

CREATE TABLE IF NOT EXISTS public.web_account_links (
  supabase_user_id UUID PRIMARY KEY,
  android_user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN ('ACTIVE', 'REVOKED')),
  linked_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  revoked_at TIMESTAMPTZ,
  imported_profile_at TIMESTAMPTZ,
  imported_vehicle_count INTEGER NOT NULL DEFAULT 0,
  last_import_at TIMESTAMPTZ,
  source TEXT NOT NULL DEFAULT 'WEBSITE_ACCOUNT_LINK',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_web_account_links_active_android
  ON public.web_account_links(android_user_id)
  WHERE status = 'ACTIVE';
CREATE INDEX IF NOT EXISTS idx_web_account_links_status
  ON public.web_account_links(status, linked_at DESC);

CREATE TABLE IF NOT EXISTS public.web_link_nonces (
  nonce UUID PRIMARY KEY,
  supabase_user_id UUID NOT NULL,
  android_user_id UUID NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_web_link_nonces_expiry
  ON public.web_link_nonces(expires_at);

-- No existing rows are deleted or rewritten. Website-imported vehicle records
-- remain explicitly UNVERIFIED until an official registry integration exists.
