CREATE UNIQUE INDEX IF NOT EXISTS "gateway_policy_assignments_org_mcp_access_key"
    ON "gateway_policy_assignments"("organization_id")
    WHERE "scope" = 'ORGANIZATION' AND "policy_type" = 'MCP_ACCESS';

-- Backfill a normal "Default" (Everyone -> All tools) MCP access policy for
-- every organization that already has at least one MCP server configured and
-- does not yet have an MCP access policy, matching model access policy seeding.
INSERT INTO "gateway_policies" (
    "id",
    "organization_id",
    "type",
    "name",
    "config"
)
SELECT
    'pol_mcp_default_' || s."organization_id",
    s."organization_id",
    'MCP_ACCESS'::"GatewayPolicyType",
    'Default',
    '{"patterns":["*"],"readOnlyOnly":false}'::jsonb
FROM (
    SELECT DISTINCT "organization_id"
    FROM "gateway_mcp_servers"
) s
WHERE NOT EXISTS (
    SELECT 1
    FROM "gateway_policies" p
    WHERE p."organization_id" = s."organization_id"
      AND p."type" = 'MCP_ACCESS'::"GatewayPolicyType"
)
ON CONFLICT ("organization_id", "type", "name") DO NOTHING;

INSERT INTO "gateway_policy_assignments" (
    "id",
    "policy_id",
    "policy_type",
    "organization_id",
    "scope"
)
SELECT
    'pol_mcp_default_assign_' || p."organization_id",
    p."id",
    'MCP_ACCESS'::"GatewayPolicyType",
    p."organization_id",
    'ORGANIZATION'::"GatewayPolicyAssignmentScope"
FROM "gateway_policies" p
WHERE p."id" = 'pol_mcp_default_' || p."organization_id"
  AND p."type" = 'MCP_ACCESS'::"GatewayPolicyType"
  AND NOT EXISTS (
      SELECT 1
      FROM "gateway_policy_assignments" a
      WHERE a."organization_id" = p."organization_id"
        AND a."policy_type" = 'MCP_ACCESS'::"GatewayPolicyType"
        AND a."scope" = 'ORGANIZATION'::"GatewayPolicyAssignmentScope"
  );
