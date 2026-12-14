-- AlterTable
ALTER TABLE "topic_configs" ADD COLUMN IF NOT EXISTS "clustering_model_params" JSONB,
ADD COLUMN IF NOT EXISTS "summary_model_params" JSONB;

-- CreateTable
CREATE TABLE "facet_evaluator_output_configs" (
    "evaluator_id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "clustering" JSONB NOT NULL DEFAULT '{}',
    "display" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "facet_evaluator_output_configs_pkey" PRIMARY KEY ("evaluator_id")
);

-- CreateIndex
CREATE INDEX "facet_evaluator_output_configs_project_id_idx" ON "facet_evaluator_output_configs"("project_id");

-- AddForeignKey
ALTER TABLE "facet_evaluator_output_configs" ADD CONSTRAINT "facet_evaluator_output_configs_evaluator_id_fkey" FOREIGN KEY ("evaluator_id") REFERENCES "evaluators"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "facet_evaluator_output_configs" ADD CONSTRAINT "facet_evaluator_output_configs_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;
