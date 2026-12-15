-- AlterTable
ALTER TABLE "in_app_agent_runs"
ADD COLUMN "model_source" TEXT,
ADD COLUMN "llm_api_key_id" TEXT;

-- CreateTable
CREATE TABLE "in_app_agent_model_configs" (
    "id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "organization_id" TEXT NOT NULL,
    "project_id" TEXT,
    "llm_api_key_id" TEXT,
    "provider" TEXT NOT NULL,
    "adapter" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "small_model" TEXT,
    "model_params" JSONB,
    "blocked_at" TIMESTAMP(3),
    "block_reason" TEXT,
    "block_message" TEXT,
    "created_by_user_id" TEXT,
    "updated_by_user_id" TEXT,

    CONSTRAINT "in_app_agent_model_configs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "projects_id_org_id_key" ON "projects"("id", "org_id");

-- CreateIndex
CREATE UNIQUE INDEX "in_app_agent_model_configs_project_id_key" ON "in_app_agent_model_configs"("project_id");

-- CreateIndex
CREATE UNIQUE INDEX "in_app_agent_model_configs_organization_id_default_key" ON "in_app_agent_model_configs"("organization_id") WHERE "project_id" IS NULL;

-- CreateIndex
CREATE INDEX "in_app_agent_model_configs_organization_id_idx" ON "in_app_agent_model_configs"("organization_id");

-- CreateIndex
CREATE INDEX "in_app_agent_model_configs_llm_api_key_id_idx" ON "in_app_agent_model_configs"("llm_api_key_id");

-- AddForeignKey
ALTER TABLE "in_app_agent_model_configs" ADD CONSTRAINT "in_app_agent_model_configs_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "in_app_agent_model_configs" ADD CONSTRAINT "in_app_agent_model_configs_project_id_organization_id_fkey" FOREIGN KEY ("project_id", "organization_id") REFERENCES "projects"("id", "org_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "in_app_agent_model_configs" ADD CONSTRAINT "in_app_agent_model_configs_llm_api_key_id_fkey" FOREIGN KEY ("llm_api_key_id") REFERENCES "llm_api_keys"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "in_app_agent_model_configs" ADD CONSTRAINT "in_app_agent_model_configs_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "in_app_agent_model_configs" ADD CONSTRAINT "in_app_agent_model_configs_updated_by_user_id_fkey" FOREIGN KEY ("updated_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
