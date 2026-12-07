-- Track the timestamp of the latest applied security event per user to discard out-of-order events.
ALTER TABLE "security_user_states"
  ADD COLUMN IF NOT EXISTS "last_event_occurred_at" TIMESTAMPTZ(6);

-- Backfill restricted states whose invalidated_at equals the event's occurredAt.
-- Legacy ACTIVE rows remain NULL because invalidated_at holds the prior restriction date,
-- and must be reconciled against G7 before enabling SECURITY_EVENTS_ENABLED=true.
UPDATE "security_user_states"
SET "last_event_occurred_at" = "invalidated_at"
WHERE "last_event_occurred_at" IS NULL
  AND "status" IN ('BLOCKED', 'DEACTIVATED', 'ROLE_CHANGED')
  AND "invalidated_at" IS NOT NULL;

-- Retain occurredAt in the event inbox for auditability and future reconciliation.
ALTER TABLE "security_user_event_inbox"
  ADD COLUMN IF NOT EXISTS "occurred_at" TIMESTAMPTZ(6);
