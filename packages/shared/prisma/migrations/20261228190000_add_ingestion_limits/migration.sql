-- CreateEnum
CREATE TYPE "ingestion_limit_interval" AS ENUM ('DAILY', 'WEEKLY', 'MONTHLY');

-- CreateEnum
CREATE TYPE "ingestion_limit_metric" AS ENUM ('BILLABLE_UNITS');

-- CreateTable
CREATE TABLE "ingestion_limits" (
    "id" TEXT NOT NULL,
    "org_id" TEXT NOT NULL,
    "project_id" TEXT,
    "metric" "ingestion_limit_metric" NOT NULL DEFAULT 'BILLABLE_UNITS',
    "interval" "ingestion_limit_interval" NOT NULL,
    "limit_value" BIGINT NOT NULL,
    "enforced_by_org" BOOLEAN NOT NULL DEFAULT false,
    "created_by_user_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ingestion_limits_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ingestion_limits_org_id_idx" ON "ingestion_limits"("org_id");

-- CreateIndex
CREATE INDEX "ingestion_limits_project_id_idx" ON "ingestion_limits"("project_id");

-- CreateIndex
CREATE UNIQUE INDEX "ingestion_limits_org_id_project_id_metric_interval_key" ON "ingestion_limits"("org_id", "project_id", "metric", "interval");

-- Partial unique index for org-level limits where project_id IS NULL (Postgres treats NULLs as distinct in standard unique constraints).
CREATE UNIQUE INDEX "ingestion_limits_org_id_metric_interval_org_level_key"
ON "ingestion_limits"("org_id", "metric", "interval")
WHERE "project_id" IS NULL;

-- AddForeignKey
ALTER TABLE "ingestion_limits" ADD CONSTRAINT "ingestion_limits_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ingestion_limits" ADD CONSTRAINT "ingestion_limits_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;
