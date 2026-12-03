DO $$ BEGIN
  CREATE TYPE "GatewayModelAccessAssignmentScope" AS ENUM ('ORGANIZATION', 'GROUP', 'USER', 'API_KEY');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "gateway_model_access_policies" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "allowed_models" JSONB NOT NULL DEFAULT '[]',
    "only_priced_models" BOOLEAN NOT NULL DEFAULT false,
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
    ON "gateway_model_access_policy_assignments"("organization_id")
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

-- Backfill a normal "Default" (Everyone) policy for every existing gateway
-- organization: `["*"]` when all connections had unrestricted allowed_models,
-- or the union of `<connection>:*` and `<connection>:<model>` across all
-- connections (regardless of status) when any connection had an allowlist.
WITH org_gateway_summary AS (
    SELECT
        "organization_id",
        bool_or("allowed_models" IS NOT NULL) AS has_allowlist
    FROM "gateway_ai_connections"
    GROUP BY "organization_id"
),
org_default_patterns AS (
    SELECT
        o."organization_id",
        CASE
            WHEN NOT o.has_allowlist THEN '["*"]'::jsonb
            ELSE COALESCE(
                (
                    SELECT jsonb_agg(DISTINCT p.pattern ORDER BY p.pattern)
                    FROM "gateway_ai_connections" c
                    CROSS JOIN LATERAL (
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
                    ) p
                    WHERE c."organization_id" = o."organization_id"
                ),
                '[]'::jsonb
            )
        END AS "allowed_models"
    FROM org_gateway_summary o
)
INSERT INTO "gateway_model_access_policies" ("id", "organization_id", "name", "allowed_models")
SELECT
    'pol_default_' || "organization_id",
    "organization_id",
    'Default',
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
WHERE p."id" = 'pol_default_' || p."organization_id"
  AND NOT EXISTS (
      SELECT 1
      FROM "gateway_model_access_policy_assignments" a
      WHERE a."organization_id" = p."organization_id"
        AND a."scope" = 'ORGANIZATION'
  );
