DO $$ BEGIN
  CREATE TYPE "GatewayMcpAuthType" AS ENUM ('NONE');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "GatewayMcpCapability" AS ENUM ('TOOLS', 'PROMPTS', 'RESOURCES', 'ELICITATION');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "gateway_mcp_servers" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "status" "GatewayConnectionStatus" NOT NULL DEFAULT 'enabled',
    "auth_type" "GatewayMcpAuthType" NOT NULL DEFAULT 'NONE',
    "disabled_capabilities" "GatewayMcpCapability"[] NOT NULL DEFAULT ARRAY[]::"GatewayMcpCapability"[],
    "created_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "gateway_mcp_servers_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "gateway_mcp_servers_organization_id_fkey"
        FOREIGN KEY ("organization_id") REFERENCES "organizations"("id")
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "gateway_mcp_servers_created_by_fkey"
        FOREIGN KEY ("created_by") REFERENCES "users"("id")
        ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "gateway_mcp_servers_organization_id_name_key"
    ON "gateway_mcp_servers"("organization_id", "name");

CREATE INDEX IF NOT EXISTS "gateway_mcp_servers_org_created_at_id_idx"
    ON "gateway_mcp_servers"("organization_id", "created_at", "id");
