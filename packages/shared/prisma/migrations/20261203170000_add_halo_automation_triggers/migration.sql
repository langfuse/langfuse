BEGIN;

ALTER TABLE "halo_automations" ADD COLUMN "triggers" TEXT[];
UPDATE "halo_automations" SET "triggers" = ARRAY["cron"];
ALTER TABLE "halo_automations"
  ALTER COLUMN "triggers" SET NOT NULL,
  DROP COLUMN "cron";

COMMIT;
