CREATE UNIQUE INDEX "llm_api_keys_organization_id_id_key"
  ON "llm_api_keys" ("organization_id", "id");

ALTER TABLE "topic_configs"
  ALTER COLUMN "project_id" DROP NOT NULL,
  ADD COLUMN "organization_id" TEXT REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD COLUMN "max_sampling" DOUBLE PRECISION,
  ADD COLUMN "require_filter" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "max_snapshot_traces" INTEGER,
  ADD CONSTRAINT "topic_configs_owner_check"
    CHECK (num_nonnulls("project_id", "organization_id") = 1),
  ADD CONSTRAINT "topic_configs_policy_check"
    CHECK ("organization_id" IS NOT NULL OR
      ("max_sampling" IS NULL AND NOT "require_filter" AND "max_snapshot_traces" IS NULL)),
  -- The existing single-column FKs clear deleted keys. Check the owner after
  -- those actions, and never clear organization_id on a connection deletion.
  ADD CONSTRAINT "topic_configs_org_summary_fkey"
    FOREIGN KEY ("organization_id", "summary_llm_api_key_id")
    REFERENCES "llm_api_keys" ("organization_id", "id") DEFERRABLE INITIALLY DEFERRED,
  ADD CONSTRAINT "topic_configs_org_embedding_fkey"
    FOREIGN KEY ("organization_id", "embedding_llm_api_key_id")
    REFERENCES "llm_api_keys" ("organization_id", "id") DEFERRABLE INITIALLY DEFERRED,
  ADD CONSTRAINT "topic_configs_org_clustering_fkey"
    FOREIGN KEY ("organization_id", "clustering_llm_api_key_id")
    REFERENCES "llm_api_keys" ("organization_id", "id") DEFERRABLE INITIALLY DEFERRED;

CREATE UNIQUE INDEX "topic_configs_organization_id_key"
  ON "topic_configs" ("organization_id");
