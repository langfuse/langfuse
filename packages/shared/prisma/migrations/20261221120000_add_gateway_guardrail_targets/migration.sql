DO $$ BEGIN
  CREATE TYPE "GatewayGuardrailTarget" AS ENUM (
    'LAST_TURN',
    'ENTIRE_INPUT',
    'OUTPUT',
    'TOOL_CALL_ARGUMENTS',
    'TOOL_CALL_RESULTS'
  );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "gateway_guardrails"
  ADD COLUMN IF NOT EXISTS "targets" "GatewayGuardrailTarget"[] NOT NULL DEFAULT ARRAY[]::"GatewayGuardrailTarget"[],
  ALTER COLUMN "scope" DROP NOT NULL;

UPDATE "gateway_guardrails"
SET "targets" = CASE "scope"
  WHEN 'LAST_TURN' THEN ARRAY['LAST_TURN']::"GatewayGuardrailTarget"[]
  WHEN 'ENTIRE_INPUT' THEN ARRAY['ENTIRE_INPUT']::"GatewayGuardrailTarget"[]
  WHEN 'OUTPUT' THEN ARRAY['OUTPUT']::"GatewayGuardrailTarget"[]
  WHEN 'LAST_TURN_AND_OUTPUT' THEN ARRAY['LAST_TURN', 'OUTPUT']::"GatewayGuardrailTarget"[]
  WHEN 'ENTIRE_INPUT_AND_OUTPUT' THEN ARRAY['ENTIRE_INPUT', 'OUTPUT']::"GatewayGuardrailTarget"[]
  ELSE ARRAY['LAST_TURN']::"GatewayGuardrailTarget"[]
END
WHERE cardinality("targets") = 0;
