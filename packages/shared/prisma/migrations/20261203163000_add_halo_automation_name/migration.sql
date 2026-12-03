ALTER TABLE "halo_automations" ADD COLUMN "name" TEXT;

UPDATE "halo_automations"
SET "name" = COALESCE(
  NULLIF(RTRIM(LEFT(BTRIM(REGEXP_REPLACE("instruction", '[[:space:]]+', ' ', 'g')), 80)), ''),
  'Untitled automation'
);

ALTER TABLE "halo_automations" ALTER COLUMN "name" SET NOT NULL;
