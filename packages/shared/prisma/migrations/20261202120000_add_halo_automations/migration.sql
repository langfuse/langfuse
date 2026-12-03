-- CreateTable
CREATE TABLE "halo_automations" (
    "id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "creator_id" TEXT,
    "name" TEXT NOT NULL,
    "instruction" TEXT NOT NULL,
    "triggers" TEXT[] NOT NULL,
    "time_zone" TEXT NOT NULL,
    "capabilities" TEXT[],
    "max_duration_seconds" INTEGER NOT NULL,
    "evaluated_through" TIMESTAMP(3) NOT NULL,
    "paused_at" TIMESTAMP(3),
    "deleted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "halo_automations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "halo_automation_runs" (
    "mcp_api_key_id" TEXT,
    "id" TEXT NOT NULL,
    "automation_id" TEXT NOT NULL,
    "occurrence_key" TEXT,
    "intended_local_time" TEXT,
    "time_zone" TEXT,
    "scheduled_at" TIMESTAMP(3),
    "triggered_by_user_id" TEXT,
    "instruction" TEXT NOT NULL,
    "capabilities" TEXT[],
    "requested_duration_seconds" INTEGER NOT NULL,
    "effective_duration_seconds" INTEGER,
    "status" TEXT NOT NULL,
    "reason" TEXT,
    "dispatched_at" TIMESTAMP(3),
    "started_at" TIMESTAMP(3),
    "finished_at" TIMESTAMP(3),
    "lease_expires_at" TIMESTAMP(3),
    "conversation_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "halo_automation_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "halo_automations_project_id_creator_id_deleted_at_idx" ON "halo_automations"("project_id", "creator_id", "deleted_at");

-- CreateIndex
CREATE UNIQUE INDEX "halo_automation_runs_mcp_api_key_id_key" ON "halo_automation_runs"("mcp_api_key_id");

-- CreateIndex
CREATE INDEX "halo_automation_runs_automation_id_created_at_id_idx" ON "halo_automation_runs"("automation_id", "created_at", "id");

-- CreateIndex
CREATE INDEX "halo_automation_runs_status_scheduled_at_idx" ON "halo_automation_runs"("status", "scheduled_at");

-- CreateIndex
CREATE UNIQUE INDEX "halo_automation_runs_automation_id_occurrence_key_key" ON "halo_automation_runs"("automation_id", "occurrence_key");

-- AddForeignKey
ALTER TABLE "halo_automations" ADD CONSTRAINT "halo_automations_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "halo_automations" ADD CONSTRAINT "halo_automations_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "halo_automation_runs" ADD CONSTRAINT "halo_automation_runs_automation_id_fkey" FOREIGN KEY ("automation_id") REFERENCES "halo_automations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
