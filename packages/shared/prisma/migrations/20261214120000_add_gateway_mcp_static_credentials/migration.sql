ALTER TYPE "GatewayMcpAuthType" ADD VALUE IF NOT EXISTS 'API_KEY_SHARED';
ALTER TYPE "GatewayMcpAuthType" ADD VALUE IF NOT EXISTS 'API_KEY_USER';

ALTER TABLE "gateway_mcp_servers"
    ADD COLUMN IF NOT EXISTS "auth_header_name" TEXT,
    ADD COLUMN IF NOT EXISTS "auth_header_prefix" TEXT,
    ADD COLUMN IF NOT EXISTS "encrypted_credential" TEXT;

CREATE TABLE IF NOT EXISTS "gateway_mcp_user_credentials" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "server_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "encrypted_credential" TEXT NOT NULL,
    "display_secret_key" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "gateway_mcp_user_credentials_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "gateway_mcp_user_credentials_organization_id_fkey"
        FOREIGN KEY ("organization_id") REFERENCES "organizations"("id")
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "gateway_mcp_user_credentials_server_id_fkey"
        FOREIGN KEY ("server_id") REFERENCES "gateway_mcp_servers"("id")
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "gateway_mcp_user_credentials_user_id_fkey"
        FOREIGN KEY ("user_id") REFERENCES "users"("id")
        ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "gateway_mcp_user_credentials_organization_id_server_id_user_id_key"
    ON "gateway_mcp_user_credentials"("organization_id", "server_id", "user_id");

CREATE INDEX IF NOT EXISTS "gateway_mcp_user_credentials_org_user_idx"
    ON "gateway_mcp_user_credentials"("organization_id", "user_id");

CREATE INDEX IF NOT EXISTS "gateway_mcp_user_credentials_server_idx"
    ON "gateway_mcp_user_credentials"("server_id");
