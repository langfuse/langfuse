DO $$ BEGIN
  CREATE TYPE "GatewayMcpServerType" AS ENUM ('REMOTE', 'VIRTUAL');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "gateway_mcp_servers"
    ADD COLUMN IF NOT EXISTS "type" "GatewayMcpServerType" NOT NULL DEFAULT 'REMOTE',
    ADD COLUMN IF NOT EXISTS "instructions" TEXT,
    ALTER COLUMN "url" DROP NOT NULL;

CREATE TABLE IF NOT EXISTS "gateway_mcp_virtual_server_sources" (
    "id" TEXT NOT NULL,
    "virtual_server_id" TEXT NOT NULL,
    "source_server_id" TEXT NOT NULL,
    "tools" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "position" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "gateway_mcp_virtual_server_sources_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "gateway_mcp_virtual_server_sources_virtual_server_id_fkey"
        FOREIGN KEY ("virtual_server_id") REFERENCES "gateway_mcp_servers"("id")
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "gateway_mcp_virtual_server_sources_source_server_id_fkey"
        FOREIGN KEY ("source_server_id") REFERENCES "gateway_mcp_servers"("id")
        ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "gateway_mcp_virtual_server_sources_virtual_source_key"
    ON "gateway_mcp_virtual_server_sources"("virtual_server_id", "source_server_id");

CREATE INDEX IF NOT EXISTS "gateway_mcp_virtual_server_sources_source_idx"
    ON "gateway_mcp_virtual_server_sources"("source_server_id");
