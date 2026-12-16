-- AlterTable
ALTER TABLE "tracing_readiness_settings" ADD COLUMN IF NOT EXISTS "session_idle_ms" INTEGER;
