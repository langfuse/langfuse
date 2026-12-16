DO $$
BEGIN
  IF to_regclass('gateway_model_access_policies') IS NOT NULL THEN
    INSERT INTO "gateway_policies" (
        "id",
        "organization_id",
        "type",
        "name",
        "config",
        "created_by",
        "created_at",
        "updated_at"
    )
    SELECT
        p."id",
        p."organization_id",
        'MODEL_ACCESS'::"GatewayPolicyType",
        p."name",
        jsonb_build_object(
            'modelPatterns',
            CASE
                WHEN jsonb_typeof(p."allowed_models") = 'array' THEN p."allowed_models"
                ELSE '[]'::jsonb
            END,
            'onlyPricedModels', p."only_priced_models",
            'allowFastMode', p."allow_fast_mode",
            'maxReasoningLevel', lower(p."max_reasoning_level"::text)
        ),
        p."created_by",
        p."created_at",
        p."updated_at"
    FROM "gateway_model_access_policies" p;
  END IF;

  IF to_regclass('gateway_model_access_policy_assignments') IS NOT NULL THEN
    INSERT INTO "gateway_policy_assignments" (
        "id",
        "policy_id",
        "policy_type",
        "organization_id",
        "scope",
        "api_key_id",
        "user_id",
        "group_id",
        "created_at"
    )
    SELECT
        a."id",
        a."policy_id",
        'MODEL_ACCESS'::"GatewayPolicyType",
        a."organization_id",
        a."scope"::text::"GatewayPolicyAssignmentScope",
        a."api_key_id",
        a."user_id",
        a."group_id",
        a."created_at"
    FROM "gateway_model_access_policy_assignments" a;
  END IF;
END $$;

DROP TABLE IF EXISTS "gateway_model_access_policy_assignments";
DROP TABLE IF EXISTS "gateway_model_access_policies";
DROP TYPE IF EXISTS "GatewayModelAccessAssignmentScope";
DROP TYPE IF EXISTS "GatewayReasoningLevel";
