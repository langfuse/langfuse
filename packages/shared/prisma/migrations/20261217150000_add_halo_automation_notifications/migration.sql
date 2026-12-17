-- CreateEnum
CREATE TYPE "HaloAutomationNotificationDestinationType" AS ENUM ('SLACK');

-- CreateEnum
CREATE TYPE "HaloAutomationNotificationDeliveryStatus" AS ENUM ('PENDING', 'DELIVERED', 'FAILED');

-- CreateTable
CREATE TABLE "halo_automation_notification_destinations" (
    "id" TEXT NOT NULL,
    "automation_id" TEXT NOT NULL,
    "type" "HaloAutomationNotificationDestinationType" NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "config" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "halo_automation_notification_destinations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "halo_automation_run_notifications" (
    "id" TEXT NOT NULL,
    "automation_run_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "link" TEXT,
    "report_blocks" JSONB NOT NULL DEFAULT '[]',
    "status" "HaloAutomationNotificationDeliveryStatus" NOT NULL DEFAULT 'PENDING',
    "delivery_results" JSONB,
    "delivered_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "halo_automation_run_notifications_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "halo_automation_notification_destinations_automation_id_idx" ON "halo_automation_notification_destinations"("automation_id");

-- CreateIndex
CREATE UNIQUE INDEX "halo_automation_run_notifications_automation_run_id_key" ON "halo_automation_run_notifications"("automation_run_id");

-- AddForeignKey
ALTER TABLE "halo_automation_notification_destinations" ADD CONSTRAINT "halo_automation_notification_destinations_automation_id_fkey" FOREIGN KEY ("automation_id") REFERENCES "halo_automations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "halo_automation_run_notifications" ADD CONSTRAINT "halo_automation_run_notifications_automation_run_id_fkey" FOREIGN KEY ("automation_run_id") REFERENCES "halo_automation_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
