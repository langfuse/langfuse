-- CreateEnum
CREATE TYPE "HaloAutomationTriggerType" AS ENUM ('SCHEDULE');

-- AlterTable
ALTER TABLE "in_app_agent_runs" ADD COLUMN     "expires_at" TIMESTAMP(3),
ADD COLUMN     "lease_expires_at" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "halo_automations" (
    "id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "created_by_user_id" TEXT,
    "name" TEXT NOT NULL,
    "instruction" TEXT NOT NULL,
    "max_duration_seconds" INTEGER NOT NULL,
    "schedule_cursor" TIMESTAMP(3) NOT NULL,
    "paused_at" TIMESTAMP(3),
    "deleted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "halo_automations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "halo_automation_triggers" (
    "id" TEXT NOT NULL,
    "automation_id" TEXT NOT NULL,
    "type" "HaloAutomationTriggerType" NOT NULL,
    "position" INTEGER NOT NULL,
    "cron" TEXT NOT NULL,
    "time_zone" TEXT NOT NULL,

    CONSTRAINT "halo_automation_triggers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "halo_automation_runs" (
    "id" TEXT NOT NULL,
    "automation_id" TEXT NOT NULL,
    "occurrence_key" TEXT,
    "agent_run_id" TEXT,
    "agent_run_project_id" TEXT,
    "scheduled_at" TIMESTAMP(3),
    "manually_triggered_by_user_id" TEXT,
    "instruction" TEXT NOT NULL,
    "requested_duration_seconds" INTEGER NOT NULL,
    "effective_duration_seconds" INTEGER,
    "status" TEXT NOT NULL,
    "reason" TEXT,
    "dispatched_at" TIMESTAMP(3),
    "started_at" TIMESTAMP(3),
    "finished_at" TIMESTAMP(3),
    "conversation_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "halo_automation_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "halo_automations_project_id_created_by_user_id_deleted_at_idx" ON "halo_automations"("project_id", "created_by_user_id", "deleted_at");

-- CreateIndex
CREATE UNIQUE INDEX "halo_automation_triggers_automation_id_type_position_key" ON "halo_automation_triggers"("automation_id", "type", "position");

-- CreateIndex
CREATE INDEX "halo_automation_runs_automation_id_created_at_id_idx" ON "halo_automation_runs"("automation_id", "created_at", "id");

-- CreateIndex
CREATE INDEX "halo_automation_runs_status_scheduled_at_idx" ON "halo_automation_runs"("status", "scheduled_at");

-- CreateIndex
CREATE UNIQUE INDEX "halo_automation_runs_automation_id_occurrence_key_key" ON "halo_automation_runs"("automation_id", "occurrence_key");

-- CreateIndex
CREATE UNIQUE INDEX "halo_automation_runs_agent_run_id_agent_run_project_id_key" ON "halo_automation_runs"("agent_run_id", "agent_run_project_id");

-- CreateIndex
CREATE INDEX "in_app_agent_runs_project_id_mcp_api_key_id_idx" ON "in_app_agent_runs"("project_id", "mcp_api_key_id");

-- AddForeignKey
ALTER TABLE "halo_automations" ADD CONSTRAINT "halo_automations_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "halo_automations" ADD CONSTRAINT "halo_automations_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "halo_automation_triggers" ADD CONSTRAINT "halo_automation_triggers_automation_id_fkey" FOREIGN KEY ("automation_id") REFERENCES "halo_automations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "halo_automation_runs" ADD CONSTRAINT "halo_automation_runs_automation_id_fkey" FOREIGN KEY ("automation_id") REFERENCES "halo_automations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "halo_automation_runs" ADD CONSTRAINT "halo_automation_runs_manually_triggered_by_user_id_fkey" FOREIGN KEY ("manually_triggered_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "halo_automation_runs" ADD CONSTRAINT "halo_automation_runs_agent_run_id_agent_run_project_id_fkey" FOREIGN KEY ("agent_run_id", "agent_run_project_id") REFERENCES "in_app_agent_runs"("id", "project_id") ON DELETE SET NULL ON UPDATE CASCADE;
