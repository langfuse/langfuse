ALTER TYPE "GatewaySpendLimitScope" ADD VALUE IF NOT EXISTS 'GROUP';
ALTER TYPE "GatewaySpendLimitScope" ADD VALUE IF NOT EXISTS 'GROUP_MEMBER_DEFAULT';

ALTER TABLE "gateway_spend_limits" ADD COLUMN IF NOT EXISTS "group_id" TEXT;

DO $$ BEGIN
  ALTER TABLE "gateway_spend_limits"
    ADD CONSTRAINT "gateway_spend_limits_group_id_fkey"
    FOREIGN KEY ("group_id") REFERENCES "groups"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "gateway_spend_limits" DROP CONSTRAINT IF EXISTS "gateway_spend_limits_scope_check";
ALTER TABLE "gateway_spend_limits"
  ADD CONSTRAINT "gateway_spend_limits_scope_check"
  -- Compares as text: Postgres cannot use a new enum value in the transaction that adds it.
  CHECK (
    ("scope"::text = 'API_KEY') = ("api_key_id" IS NOT NULL)
    AND ("scope"::text = 'USER') = ("user_id" IS NOT NULL)
    AND ("scope"::text IN ('GROUP', 'GROUP_MEMBER_DEFAULT')) = ("group_id" IS NOT NULL)
  );

-- Subject-less scopes (API_KEY_DEFAULT, USER_DEFAULT, ORGANIZATION) stay unique per org and scope,
-- while each group can have both a shared GROUP total and a GROUP_MEMBER_DEFAULT budget.
DROP INDEX IF EXISTS "gateway_spend_limits_organization_id_default_scope_key";
CREATE UNIQUE INDEX "gateway_spend_limits_organization_id_default_scope_key"
  ON "gateway_spend_limits"("organization_id", "scope")
  WHERE "api_key_id" IS NULL AND "user_id" IS NULL AND "group_id" IS NULL;

DROP INDEX IF EXISTS "gateway_spend_limits_organization_id_group_id_interval_key";
DROP INDEX IF EXISTS "gateway_spend_limits_organization_id_group_id_scope_interval_key";
DROP INDEX IF EXISTS "gateway_spend_limits_organization_id_group_id_key";
CREATE UNIQUE INDEX IF NOT EXISTS "gateway_spend_limits_organization_id_group_id_scope_key"
  ON "gateway_spend_limits"("organization_id", "group_id", "scope");

CREATE INDEX IF NOT EXISTS "gateway_spend_limits_group_id_idx"
  ON "gateway_spend_limits"("group_id");

ALTER TYPE "GatewayGuardrailAssignmentScope" ADD VALUE IF NOT EXISTS 'GROUP';

ALTER TABLE "gateway_guardrail_assignments" ADD COLUMN IF NOT EXISTS "group_id" TEXT;

DO $$ BEGIN
  ALTER TABLE "gateway_guardrail_assignments"
    ADD CONSTRAINT "gateway_guardrail_assignments_group_id_fkey"
    FOREIGN KEY ("group_id") REFERENCES "groups"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "gateway_guardrail_assignments" DROP CONSTRAINT IF EXISTS "gateway_guardrail_assignments_scope_check";
ALTER TABLE "gateway_guardrail_assignments"
  ADD CONSTRAINT "gateway_guardrail_assignments_scope_check"
  CHECK (
    ("scope"::text = 'API_KEY') = ("api_key_id" IS NOT NULL)
    AND ("scope"::text = 'USER') = ("user_id" IS NOT NULL)
    AND ("scope"::text = 'GROUP') = ("group_id" IS NOT NULL)
  );

CREATE INDEX IF NOT EXISTS "gateway_guardrail_assignments_group_id_organization_id_idx"
  ON "gateway_guardrail_assignments"("group_id", "organization_id");

CREATE UNIQUE INDEX IF NOT EXISTS "gateway_guardrail_assignments_group_key"
  ON "gateway_guardrail_assignments"("guardrail_id", "group_id")
  WHERE "group_id" IS NOT NULL;
