DO $$ BEGIN
  CREATE TYPE "GatewayReasoningLevel" AS ENUM ('NONE', 'MINIMAL', 'LOW', 'MEDIUM', 'HIGH', 'XHIGH', 'MAX');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "gateway_model_access_policies"
  ADD COLUMN IF NOT EXISTS "allow_fast_mode" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "max_reasoning_level" "GatewayReasoningLevel";
