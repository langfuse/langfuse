-- Per-project Topics processing knobs (timeout, retries, concurrency, output tokens).
ALTER TABLE "topic_configs" ADD COLUMN "processing" JSONB;
