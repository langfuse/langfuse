DO $$ BEGIN
  CREATE TYPE "GatewayModelAccessAssignmentScope" AS ENUM ('ORGANIZATION', 'GROUP', 'USER', 'API_KEY');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "gateway_model_access_policies" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "allowed_models" JSONB NOT NULL DEFAULT '[]',
    "created_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "gateway_model_access_policies_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "gateway_model_access_policies_organization_id_fkey"
        FOREIGN KEY ("organization_id") REFERENCES "organizations"("id")
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "gateway_model_access_policies_created_by_fkey"
        FOREIGN KEY ("created_by") REFERENCES "users"("id")
        ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "gateway_model_access_policies_organization_id_idx"
    ON "gateway_model_access_policies"("organization_id");

CREATE UNIQUE INDEX IF NOT EXISTS "gateway_model_access_policies_organization_id_name_key"
    ON "gateway_model_access_policies"("organization_id", "name");

CREATE UNIQUE INDEX IF NOT EXISTS "gateway_model_access_policies_organization_default_key"
    ON "gateway_model_access_policies"("organization_id")
    WHERE "is_default" = true;

CREATE TABLE IF NOT EXISTS "gateway_model_access_policy_assignments" (
    "id" TEXT NOT NULL,
    "policy_id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "scope" "GatewayModelAccessAssignmentScope" NOT NULL,
    "api_key_id" TEXT,
    "user_id" TEXT,
    "group_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "gateway_model_access_policy_assignments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "gateway_model_access_policy_assignments_policy_id_fkey"
        FOREIGN KEY ("policy_id") REFERENCES "gateway_model_access_policies"("id")
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "gateway_model_access_policy_assignments_organization_id_fkey"
        FOREIGN KEY ("organization_id") REFERENCES "organizations"("id")
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "gateway_model_access_policy_assignments_api_key_id_fkey"
        FOREIGN KEY ("api_key_id") REFERENCES "api_keys"("id")
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "gateway_model_access_policy_assignments_user_id_fkey"
        FOREIGN KEY ("user_id") REFERENCES "users"("id")
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "gateway_model_access_policy_assignments_group_id_fkey"
        FOREIGN KEY ("group_id") REFERENCES "groups"("id")
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "gateway_model_access_policy_assignments_scope_check"
        CHECK (
            ("scope" = 'API_KEY') = ("api_key_id" IS NOT NULL)
            AND ("scope" = 'USER') = ("user_id" IS NOT NULL)
            AND ("scope" = 'GROUP') = ("group_id" IS NOT NULL)
        )
);

CREATE INDEX IF NOT EXISTS "gateway_model_access_policy_assignments_organization_id_scope_idx"
    ON "gateway_model_access_policy_assignments"("organization_id", "scope");

CREATE INDEX IF NOT EXISTS "gateway_model_access_policy_assignments_api_key_id_idx"
    ON "gateway_model_access_policy_assignments"("api_key_id");

CREATE INDEX IF NOT EXISTS "gateway_model_access_policy_assignments_user_id_organization_id_idx"
    ON "gateway_model_access_policy_assignments"("user_id", "organization_id");

CREATE INDEX IF NOT EXISTS "gateway_model_access_policy_assignments_group_id_organization_id_idx"
    ON "gateway_model_access_policy_assignments"("group_id", "organization_id");

CREATE UNIQUE INDEX IF NOT EXISTS "gateway_model_access_policy_assignments_organization_key"
    ON "gateway_model_access_policy_assignments"("policy_id")
    WHERE "scope" = 'ORGANIZATION';

CREATE UNIQUE INDEX IF NOT EXISTS "gateway_model_access_policy_assignments_api_key_key"
    ON "gateway_model_access_policy_assignments"("policy_id", "api_key_id")
    WHERE "api_key_id" IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS "gateway_model_access_policy_assignments_user_key"
    ON "gateway_model_access_policy_assignments"("policy_id", "user_id")
    WHERE "user_id" IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS "gateway_model_access_policy_assignments_group_key"
    ON "gateway_model_access_policy_assignments"("policy_id", "group_id")
    WHERE "group_id" IS NOT NULL;

-- Backfill existing connection-level model allowlists into each organization's
-- Default policy so model access policies are the single source of truth.
-- Include every connection regardless of status so re-enabling a disabled or
-- errored connection later preserves its allowlist.
WITH orgs_with_allowlists AS (
    SELECT DISTINCT "organization_id"
    FROM "gateway_ai_connections"
    WHERE "allowed_models" IS NOT NULL
),
org_default_patterns AS (
    SELECT
        o."organization_id",
        COALESCE(
            jsonb_agg(DISTINCT p.pattern ORDER BY p.pattern) FILTER (WHERE p.pattern IS NOT NULL),
            '[]'::jsonb
        ) AS "allowed_models"
    FROM orgs_with_allowlists o
    LEFT JOIN "gateway_ai_connections" c
        ON c."organization_id" = o."organization_id"
    LEFT JOIN LATERAL (
        SELECT c."name" || ':*' AS pattern
        WHERE c."allowed_models" IS NULL
        UNION ALL
        SELECT c."name" || ':' || elem AS pattern
        FROM jsonb_array_elements_text(
            CASE
                WHEN jsonb_typeof(c."allowed_models") = 'array' THEN c."allowed_models"
                ELSE '[]'::jsonb
            END
        ) AS elem
        WHERE c."allowed_models" IS NOT NULL
    ) p ON true
    GROUP BY o."organization_id"
)
INSERT INTO "gateway_model_access_policies" ("id", "organization_id", "name", "is_default", "allowed_models")
SELECT
    'pol_default_' || "organization_id",
    "organization_id",
    'Default',
    true,
    "allowed_models"
FROM org_default_patterns
ON CONFLICT ("organization_id", "name") DO NOTHING;

INSERT INTO "gateway_model_access_policy_assignments" ("id", "policy_id", "organization_id", "scope")
SELECT
    'pol_default_assign_' || p."organization_id",
    p."id",
    p."organization_id",
    'ORGANIZATION'::"GatewayModelAccessAssignmentScope"
FROM "gateway_model_access_policies" p
WHERE p."is_default" = true
  AND NOT EXISTS (
      SELECT 1
      FROM "gateway_model_access_policy_assignments" a
      WHERE a."policy_id" = p."id"
        AND a."scope" = 'ORGANIZATION'
  );
