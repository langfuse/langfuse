-- AlterTable
ALTER TABLE "gateway_ai_connections" ADD COLUMN IF NOT EXISTS "external_id" TEXT;

-- AlterTable
ALTER TABLE "gateway_guardrails" ADD COLUMN IF NOT EXISTS "external_id" TEXT;
