DO $$ BEGIN
  CREATE TYPE "GatewayMcpServerType" AS ENUM ('REMOTE', 'VIRTUAL');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "gateway_mcp_servers"
    ADD COLUMN IF NOT EXISTS "type" "GatewayMcpServerType" NOT NULL DEFAULT 'REMOTE',
    ADD COLUMN IF NOT EXISTS "instructions" TEXT,
    ADD COLUMN IF NOT EXISTS "virtual_sources" JSONB,
    ALTER COLUMN "url" DROP NOT NULL;
