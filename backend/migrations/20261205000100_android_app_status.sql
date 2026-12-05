CREATE TABLE IF NOT EXISTS public.android_app_status (
  user_id UUID PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  app_version TEXT NOT NULL,
  version_code INTEGER NOT NULL CHECK (version_code > 0),
  distribution_channel TEXT NOT NULL
    CHECK (distribution_channel IN ('development', 'website-beta', 'play-store', 'other')),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_android_app_status_last_seen
  ON public.android_app_status(last_seen_at DESC);
