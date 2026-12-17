CREATE UNIQUE INDEX IF NOT EXISTS "gateway_policy_assignments_org_mcp_access_key"
    ON "gateway_policy_assignments"("organization_id")
    WHERE "scope" = 'ORGANIZATION' AND "policy_type" = 'MCP_ACCESS';
