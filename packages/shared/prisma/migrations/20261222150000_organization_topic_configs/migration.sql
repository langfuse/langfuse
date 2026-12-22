ALTER TABLE "topic_configs"
  ALTER COLUMN "project_id" DROP NOT NULL,
  ADD COLUMN "organization_id" TEXT REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD COLUMN "max_sampling_rate" DOUBLE PRECISION,
  ADD CONSTRAINT "topic_configs_owner_check"
    CHECK (num_nonnulls("project_id", "organization_id") = 1);

CREATE UNIQUE INDEX "topic_configs_organization_id_key"
  ON "topic_configs" ("organization_id");
