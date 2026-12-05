-- Monthly storage (telemetry volume) included in each plan, and extra storage packs bought per organization.
ALTER TABLE "SubscriptionPlan" ADD COLUMN "storageGb" INTEGER NOT NULL DEFAULT 1;
UPDATE "SubscriptionPlan" SET "storageGb" = 10 WHERE "id" = 'starter';
UPDATE "SubscriptionPlan" SET "storageGb" = 50 WHERE "id" = 'pro';
UPDATE "SubscriptionPlan" SET "storageGb" = 250 WHERE "id" = 'business';
ALTER TABLE "Organization" ADD COLUMN "storagePacks" INTEGER NOT NULL DEFAULT 0;
