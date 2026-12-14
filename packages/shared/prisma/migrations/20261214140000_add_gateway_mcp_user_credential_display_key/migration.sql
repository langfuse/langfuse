ALTER TABLE "gateway_mcp_user_credentials"
    ADD COLUMN IF NOT EXISTS "display_secret_key" TEXT;
