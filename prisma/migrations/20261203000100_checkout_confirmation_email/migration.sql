BEGIN;

ALTER TABLE "checkout_operations"
    ADD COLUMN "confirmation_email_encrypted" BYTEA;

COMMIT;
