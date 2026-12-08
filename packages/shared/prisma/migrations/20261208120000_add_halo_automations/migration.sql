-- CreateEnum
CREATE TYPE "HaloAutomationTriggerType" AS ENUM ('SCHEDULE');

-- CreateEnum
CREATE TYPE "HaloAutomationRunStatus" AS ENUM ('QUEUED', 'RESERVED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'CANCELED', 'TIMED_OUT', 'SKIPPED');

-- CreateEnum
CREATE TYPE "HaloAutomationRunReason" AS ENUM ('AGENT_ERROR', 'AI_FEATURES_DISABLED', 'AUTOMATION_DELETED', 'AUTOMATION_PAUSED', 'DAYLIGHT_SAVING_TIME', 'NO_WORKER_AVAILABLE', 'ORG_CONCURRENCY_LIMIT', 'ORG_DAILY_BUDGET_EXHAUSTED', 'OWNER_ACCESS_REVOKED', 'PREVIOUS_RUN_STILL_ACTIVE', 'PROJECT_CONCURRENCY_LIMIT', 'PROJECT_UNAVAILABLE', 'SCHEDULER_UNAVAILABLE', 'WORKER_LOST');

-- AlterTable
ALTER TABLE "in_app_agent_runs" ADD COLUMN     "expires_at" TIMESTAMP(3),
ADD COLUMN     "halo_automation_run_id" TEXT,
ADD COLUMN     "lease_expires_at" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "halo_automations" (
    "id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "creator_id" TEXT,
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
    "intended_local_time" TEXT,
    "time_zone" TEXT,
    "scheduled_at" TIMESTAMP(3),
    "triggered_by_user_id" TEXT,
    "instruction" TEXT NOT NULL,
    "requested_duration_seconds" INTEGER NOT NULL,
    "effective_duration_seconds" INTEGER,
    "status" "HaloAutomationRunStatus" NOT NULL,
    "reason" "HaloAutomationRunReason",
    "dispatched_at" TIMESTAMP(3),
    "started_at" TIMESTAMP(3),
    "finished_at" TIMESTAMP(3),
    "conversation_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "halo_automation_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "halo_automations_project_id_creator_id_deleted_at_idx" ON "halo_automations"("project_id", "creator_id", "deleted_at");

-- CreateIndex
CREATE UNIQUE INDEX "halo_automation_triggers_automation_id_type_position_key" ON "halo_automation_triggers"("automation_id", "type", "position");

-- CreateIndex
CREATE INDEX "halo_automation_runs_automation_id_created_at_id_idx" ON "halo_automation_runs"("automation_id", "created_at", "id");

-- CreateIndex
CREATE INDEX "halo_automation_runs_status_scheduled_at_idx" ON "halo_automation_runs"("status", "scheduled_at");

-- CreateIndex
CREATE UNIQUE INDEX "halo_automation_runs_automation_id_occurrence_key_key" ON "halo_automation_runs"("automation_id", "occurrence_key");

-- CreateIndex
CREATE UNIQUE INDEX "in_app_agent_runs_halo_automation_run_id_key" ON "in_app_agent_runs"("halo_automation_run_id");

-- CreateIndex
CREATE INDEX "in_app_agent_runs_project_id_mcp_api_key_id_idx" ON "in_app_agent_runs"("project_id", "mcp_api_key_id");

-- AddForeignKey
ALTER TABLE "halo_automations" ADD CONSTRAINT "halo_automations_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "halo_automations" ADD CONSTRAINT "halo_automations_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "halo_automation_triggers" ADD CONSTRAINT "halo_automation_triggers_automation_id_fkey" FOREIGN KEY ("automation_id") REFERENCES "halo_automations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "halo_automation_runs" ADD CONSTRAINT "halo_automation_runs_automation_id_fkey" FOREIGN KEY ("automation_id") REFERENCES "halo_automations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "in_app_agent_runs" ADD CONSTRAINT "in_app_agent_runs_halo_automation_run_id_fkey" FOREIGN KEY ("halo_automation_run_id") REFERENCES "halo_automation_runs"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;
