-- CreateEnum
CREATE TYPE "UsageThresholdAlertPeriod" AS ENUM ('BILLING_MONTH', 'DAY');

-- CreateTable
CREATE TABLE "usage_threshold_alerts" (
    "id" TEXT NOT NULL,
    "org_id" TEXT NOT NULL,
    "project_id" TEXT,
    "title" TEXT NOT NULL,
    "threshold" BIGINT NOT NULL,
    "period" "UsageThresholdAlertPeriod" NOT NULL DEFAULT 'BILLING_MONTH',
    "triggered_at" TIMESTAMP(3),
    "last_triggered_period_start" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "usage_threshold_alerts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "usage_threshold_alerts_org_id_idx" ON "usage_threshold_alerts"("org_id");

-- CreateIndex
CREATE INDEX "usage_threshold_alerts_org_id_project_id_idx" ON "usage_threshold_alerts"("org_id", "project_id");

-- CreateIndex
CREATE INDEX "usage_threshold_alerts_project_id_idx" ON "usage_threshold_alerts"("project_id");

-- AddForeignKey
ALTER TABLE "usage_threshold_alerts" ADD CONSTRAINT "usage_threshold_alerts_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "usage_threshold_alerts" ADD CONSTRAINT "usage_threshold_alerts_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;
