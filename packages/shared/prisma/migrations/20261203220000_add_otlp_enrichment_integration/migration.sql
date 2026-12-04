BEGIN;

-- Per-project OTLP Exporter: evaluator scores and optional cost as OTLP
-- logs/metrics. signal_traces defaults off (hub-mode observation re-export).
CREATE TABLE "otlp_enrichment_integrations" (
    "project_id" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "otlp_endpoint" TEXT NOT NULL,
    "protocol" TEXT NOT NULL DEFAULT 'http/protobuf',
    "export_scores" BOOLEAN NOT NULL DEFAULT true,
    "export_cost" BOOLEAN NOT NULL DEFAULT false,
    "signal_logs" BOOLEAN NOT NULL DEFAULT true,
    "signal_metrics" BOOLEAN NOT NULL DEFAULT false,
    "signal_traces" BOOLEAN NOT NULL DEFAULT false,
    "filter_eval_names" TEXT,
    "filter_environment" TEXT,
    "encrypted_headers" TEXT,
    "last_export_at" TIMESTAMP(3),
    "last_error" TEXT,
    "last_error_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "otlp_enrichment_integrations_pkey" PRIMARY KEY ("project_id")
);

ALTER TABLE "otlp_enrichment_integrations"
  ADD CONSTRAINT "otlp_enrichment_integrations_project_id_fkey"
  FOREIGN KEY ("project_id") REFERENCES "projects"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;
