DO $$ BEGIN
  CREATE TYPE "GatewayPolicyType" AS ENUM ('MODEL_ACCESS', 'MODEL_RATE_LIMIT', 'MCP_ACCESS');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "GatewayPolicyAssignmentScope" AS ENUM ('ORGANIZATION', 'GROUP', 'USER', 'API_KEY');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "gateway_policies" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "type" "GatewayPolicyType" NOT NULL,
    "name" TEXT NOT NULL,
    "config" JSONB NOT NULL DEFAULT '{}',
    "created_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "gateway_policies_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "gateway_policies_organization_id_fkey"
        FOREIGN KEY ("organization_id") REFERENCES "organizations"("id")
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "gateway_policies_created_by_fkey"
        FOREIGN KEY ("created_by") REFERENCES "users"("id")
        ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "gateway_policies_id_type_key"
    ON "gateway_policies"("id", "type");

CREATE UNIQUE INDEX IF NOT EXISTS "gateway_policies_organization_id_type_name_key"
    ON "gateway_policies"("organization_id", "type", "name");

CREATE INDEX IF NOT EXISTS "gateway_policies_organization_id_type_idx"
    ON "gateway_policies"("organization_id", "type");

CREATE TABLE IF NOT EXISTS "gateway_policy_assignments" (
    "id" TEXT NOT NULL,
    "policy_id" TEXT NOT NULL,
    "policy_type" "GatewayPolicyType" NOT NULL,
    "organization_id" TEXT NOT NULL,
    "scope" "GatewayPolicyAssignmentScope" NOT NULL,
    "api_key_id" TEXT,
    "user_id" TEXT,
    "group_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "gateway_policy_assignments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "gateway_policy_assignments_policy_id_policy_type_fkey"
        FOREIGN KEY ("policy_id", "policy_type") REFERENCES "gateway_policies"("id", "type")
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "gateway_policy_assignments_organization_id_fkey"
        FOREIGN KEY ("organization_id") REFERENCES "organizations"("id")
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "gateway_policy_assignments_api_key_id_fkey"
        FOREIGN KEY ("api_key_id") REFERENCES "api_keys"("id")
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "gateway_policy_assignments_user_id_fkey"
        FOREIGN KEY ("user_id") REFERENCES "users"("id")
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "gateway_policy_assignments_group_id_fkey"
        FOREIGN KEY ("group_id") REFERENCES "groups"("id")
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "gateway_policy_assignments_scope_check"
        CHECK (
            ("scope" = 'API_KEY') = ("api_key_id" IS NOT NULL)
            AND ("scope" = 'USER') = ("user_id" IS NOT NULL)
            AND ("scope" = 'GROUP') = ("group_id" IS NOT NULL)
        )
);

CREATE INDEX IF NOT EXISTS "gateway_policy_assignments_organization_id_policy_id_idx"
    ON "gateway_policy_assignments"("organization_id", "policy_id");

CREATE INDEX IF NOT EXISTS "gateway_policy_assignments_organization_id_scope_idx"
    ON "gateway_policy_assignments"("organization_id", "scope");

CREATE INDEX IF NOT EXISTS "gateway_policy_assignments_organization_id_policy_type_idx"
    ON "gateway_policy_assignments"("organization_id", "policy_type");

CREATE INDEX IF NOT EXISTS "gateway_policy_assignments_api_key_id_idx"
    ON "gateway_policy_assignments"("api_key_id");

CREATE INDEX IF NOT EXISTS "gateway_policy_assignments_user_id_organization_id_idx"
    ON "gateway_policy_assignments"("user_id", "organization_id");

CREATE INDEX IF NOT EXISTS "gateway_policy_assignments_group_id_organization_id_idx"
    ON "gateway_policy_assignments"("group_id", "organization_id");

CREATE UNIQUE INDEX IF NOT EXISTS "gateway_policy_assignments_org_model_access_key"
    ON "gateway_policy_assignments"("organization_id")
    WHERE "scope" = 'ORGANIZATION' AND "policy_type" = 'MODEL_ACCESS';

CREATE UNIQUE INDEX IF NOT EXISTS "gateway_policy_assignments_policy_organization_key"
    ON "gateway_policy_assignments"("policy_id")
    WHERE "scope" = 'ORGANIZATION';

CREATE UNIQUE INDEX IF NOT EXISTS "gateway_policy_assignments_policy_api_key_key"
    ON "gateway_policy_assignments"("policy_id", "api_key_id")
    WHERE "api_key_id" IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS "gateway_policy_assignments_policy_user_key"
    ON "gateway_policy_assignments"("policy_id", "user_id")
    WHERE "user_id" IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS "gateway_policy_assignments_policy_group_key"
    ON "gateway_policy_assignments"("policy_id", "group_id")
    WHERE "group_id" IS NOT NULL;
