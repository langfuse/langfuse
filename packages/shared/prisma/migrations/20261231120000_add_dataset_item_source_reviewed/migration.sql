-- Existing rows and omitted writes stay reviewed so current datasets keep
-- scoring. Trace prefill and observation batch-add persist false explicitly.
ALTER TABLE "dataset_items" ADD COLUMN "source_reviewed" BOOLEAN NOT NULL DEFAULT true;
