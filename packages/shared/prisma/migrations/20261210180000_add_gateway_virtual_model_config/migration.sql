ALTER TABLE "gateway_virtual_models"
  ADD COLUMN IF NOT EXISTS "config" JSONB;
