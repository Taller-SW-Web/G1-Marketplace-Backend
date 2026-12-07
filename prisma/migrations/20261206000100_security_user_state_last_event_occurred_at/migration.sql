-- Track the timestamp of the latest applied security event per user to discard out-of-order events.
ALTER TABLE "security_user_states"
  ADD COLUMN IF NOT EXISTS "last_event_occurred_at" TIMESTAMPTZ(6);
