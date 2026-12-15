ALTER TYPE "GatewayMcpAuthType" ADD VALUE IF NOT EXISTS 'OAUTH_USER';
ALTER TYPE "GatewayMcpAuthType" ADD VALUE IF NOT EXISTS 'OAUTH_CLIENT_CREDENTIALS';

ALTER TABLE "gateway_mcp_servers"
    ADD COLUMN IF NOT EXISTS "oauth_config" JSONB;

ALTER TABLE "gateway_mcp_user_credentials"
    ADD COLUMN IF NOT EXISTS "expires_at" TIMESTAMP(3);
