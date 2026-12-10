-- Make the exact PostgreSQL ON CONFLICT target used by trip finalization
-- inferable. The pre-existing partial unique index is not inferred by
-- ON CONFLICT (trip_id, activity_type) without its predicate.
-- NULL trip_id values remain distinct under PostgreSQL's default semantics.
CREATE UNIQUE INDEX IF NOT EXISTS idx_reward_trip_activity_conflict_target
  ON public.reward_ledger (trip_id, activity_type);
