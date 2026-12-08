-- Restore the authoritative per-trip award columns expected by the current
-- verification transaction. Some production databases were provisioned from
-- an incomplete schema snapshot, even though the original initial migration
-- contained these fields.
ALTER TABLE trips
  ADD COLUMN IF NOT EXISTS xp INTEGER,
  ADD COLUMN IF NOT EXISTS reward_points INTEGER;

-- Keep health checks aligned with the columns required by finalization.
