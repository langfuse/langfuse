-- CreateTable
CREATE TABLE "in_app_agent_tasks" (
    "project_id" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "conversation_id" TEXT NOT NULL,
    "run_id" TEXT NOT NULL,
    "tool_name" TEXT NOT NULL,
    "triggered_by_user_id" TEXT NOT NULL,
    "context" JSONB NOT NULL DEFAULT '[]',
    "status" TEXT NOT NULL,
    "status_message" TEXT,
    "result" JSONB,
    "notification_body" TEXT,
    "poll_interval_ms" INTEGER NOT NULL,
    "next_poll_at" TIMESTAMP(3) NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "finished_at" TIMESTAMP(3),
    "notified_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "in_app_agent_tasks_pkey" PRIMARY KEY ("project_id","id")
);

-- CreateIndex
CREATE INDEX "in_app_agent_tasks_notified_at_next_poll_at_idx" ON "in_app_agent_tasks"("notified_at", "next_poll_at");

-- CreateIndex
CREATE INDEX "in_app_agent_tasks_project_id_conversation_id_created_at_idx" ON "in_app_agent_tasks"("project_id", "conversation_id", "created_at");

-- AddForeignKey
ALTER TABLE "in_app_agent_tasks" ADD CONSTRAINT "in_app_agent_tasks_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "in_app_agent_tasks" ADD CONSTRAINT "in_app_agent_tasks_conversation_id_project_id_fkey" FOREIGN KEY ("conversation_id", "project_id") REFERENCES "in_app_agent_conversations"("id", "project_id") ON DELETE CASCADE ON UPDATE CASCADE;
