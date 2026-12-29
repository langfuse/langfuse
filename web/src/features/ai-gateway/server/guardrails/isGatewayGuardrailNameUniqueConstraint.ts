/** SQL name of `GatewayGuardrail @@unique([organizationId, name])`. */
const GATEWAY_GUARDRAIL_NAME_UNIQUE_CONSTRAINT =
  "gateway_guardrails_organization_id_name_key";

function prismaUniqueTargetEntries(error: {
  meta?: { target?: unknown };
}): string[] {
  const rawTarget = error.meta?.target;
  if (Array.isArray(rawTarget)) {
    return rawTarget.map(String);
  }
  if (rawTarget == null || rawTarget === "") {
    return [];
  }
  return [String(rawTarget)];
}

function normalizeConstraintField(entry: string): string {
  return entry.replaceAll("_", "").toLowerCase();
}

/**
 * True when a Prisma P2002 targets the org-scoped guardrail name unique
 * index, not an assignment partial unique index.
 */
export function isGatewayGuardrailNameUniqueConstraint(error: {
  meta?: { target?: unknown };
}): boolean {
  const target = prismaUniqueTargetEntries(error);
  if (
    target.some((entry) =>
      entry.includes(GATEWAY_GUARDRAIL_NAME_UNIQUE_CONSTRAINT),
    )
  ) {
    return true;
  }

  const fields = new Set(target.map(normalizeConstraintField));
  return fields.has("name") && fields.has("organizationid");
}
