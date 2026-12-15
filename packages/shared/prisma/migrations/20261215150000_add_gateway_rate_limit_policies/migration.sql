DO $$ BEGIN
  CREATE TYPE "GatewayRateLimitAssignmentScope" AS ENUM ('ORGANIZATION', 'GROUP', 'USER', 'API_KEY');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "GatewayRateLimitCallerScope" AS ENUM ('PER_API_KEY', 'PER_USER', 'PER_GROUP', 'SHARED');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "GatewayRateLimitModelScope" AS ENUM ('PER_MODEL', 'PER_CONNECTION', 'SHARED');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "gateway_rate_limit_policies" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "requests_per_minute" INTEGER NOT NULL,
    "model_patterns" JSONB NOT NULL DEFAULT '[]',
    "caller_scope" "GatewayRateLimitCallerScope" NOT NULL,
    "model_scope" "GatewayRateLimitModelScope" NOT NULL,
    "created_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "gateway_rate_limit_policies_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "gateway_rate_limit_policies_organization_id_fkey"
        FOREIGN KEY ("organization_id") REFERENCES "organizations"("id")
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "gateway_rate_limit_policies_created_by_fkey"
        FOREIGN KEY ("created_by") REFERENCES "users"("id")
        ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "gateway_rate_limit_policies_requests_per_minute_check"
        CHECK ("requests_per_minute" > 0)
);

CREATE INDEX IF NOT EXISTS "gateway_rate_limit_policies_organization_id_idx"
    ON "gateway_rate_limit_policies"("organization_id");

CREATE UNIQUE INDEX IF NOT EXISTS "gateway_rate_limit_policies_organization_id_name_key"
    ON "gateway_rate_limit_policies"("organization_id", "name");

CREATE TABLE IF NOT EXISTS "gateway_rate_limit_policy_assignments" (
    "id" TEXT NOT NULL,
    "policy_id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "scope" "GatewayRateLimitAssignmentScope" NOT NULL,
    "api_key_id" TEXT,
    "user_id" TEXT,
    "group_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "gateway_rate_limit_policy_assignments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "gateway_rate_limit_policy_assignments_policy_id_fkey"
        FOREIGN KEY ("policy_id") REFERENCES "gateway_rate_limit_policies"("id")
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "gateway_rate_limit_policy_assignments_organization_id_fkey"
        FOREIGN KEY ("organization_id") REFERENCES "organizations"("id")
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "gateway_rate_limit_policy_assignments_api_key_id_fkey"
        FOREIGN KEY ("api_key_id") REFERENCES "api_keys"("id")
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "gateway_rate_limit_policy_assignments_user_id_fkey"
        FOREIGN KEY ("user_id") REFERENCES "users"("id")
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "gateway_rate_limit_policy_assignments_group_id_fkey"
        FOREIGN KEY ("group_id") REFERENCES "groups"("id")
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "gateway_rate_limit_policy_assignments_scope_check"
        CHECK (
            ("scope" = 'API_KEY') = ("api_key_id" IS NOT NULL)
            AND ("scope" = 'USER') = ("user_id" IS NOT NULL)
            AND ("scope" = 'GROUP') = ("group_id" IS NOT NULL)
        )
);

CREATE INDEX IF NOT EXISTS "gateway_rate_limit_policy_assignments_org_policy_idx"
    ON "gateway_rate_limit_policy_assignments"("organization_id", "policy_id");

CREATE INDEX IF NOT EXISTS "gateway_rate_limit_policy_assignments_org_scope_idx"
    ON "gateway_rate_limit_policy_assignments"("organization_id", "scope");

CREATE INDEX IF NOT EXISTS "gateway_rate_limit_policy_assignments_api_key_id_idx"
    ON "gateway_rate_limit_policy_assignments"("api_key_id");

CREATE INDEX IF NOT EXISTS "gateway_rate_limit_policy_assignments_user_id_organization_id_idx"
    ON "gateway_rate_limit_policy_assignments"("user_id", "organization_id");

CREATE INDEX IF NOT EXISTS "gateway_rate_limit_policy_assignments_group_id_organization_id_idx"
    ON "gateway_rate_limit_policy_assignments"("group_id", "organization_id");

CREATE UNIQUE INDEX IF NOT EXISTS "gateway_rate_limit_policy_assignments_organization_key"
    ON "gateway_rate_limit_policy_assignments"("policy_id")
    WHERE "scope" = 'ORGANIZATION';

CREATE UNIQUE INDEX IF NOT EXISTS "gateway_rate_limit_policy_assignments_api_key_key"
    ON "gateway_rate_limit_policy_assignments"("policy_id", "api_key_id")
    WHERE "api_key_id" IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS "gateway_rate_limit_policy_assignments_user_key"
    ON "gateway_rate_limit_policy_assignments"("policy_id", "user_id")
    WHERE "user_id" IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS "gateway_rate_limit_policy_assignments_group_key"
    ON "gateway_rate_limit_policy_assignments"("policy_id", "group_id")
    WHERE "group_id" IS NOT NULL;
