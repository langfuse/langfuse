-- AlterTable
ALTER TABLE "organizations" ADD COLUMN     "cloud_monthly_ingestion_limit" INTEGER,
ADD COLUMN     "cloud_monthly_ingestion_limit_state" TEXT;
