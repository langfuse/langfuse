-- CreateEnum
CREATE TYPE "CloudSpendAlertType" AS ENUM ('SPEND', 'UNITS');

-- AlterTable
ALTER TABLE "cloud_spend_alerts"
ADD COLUMN "type" "CloudSpendAlertType" NOT NULL DEFAULT 'SPEND',
ADD COLUMN "threshold_units" BIGINT;
