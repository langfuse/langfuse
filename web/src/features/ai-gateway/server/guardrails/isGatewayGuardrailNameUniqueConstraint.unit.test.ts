import { describe, expect, it } from "vitest";
import { isGatewayGuardrailNameUniqueConstraint } from "./isGatewayGuardrailNameUniqueConstraint";

describe("isGatewayGuardrailNameUniqueConstraint", () => {
  it("matches Prisma field names and the SQL unique index name", () => {
    expect(
      isGatewayGuardrailNameUniqueConstraint({
        meta: { target: ["organizationId", "name"] },
      }),
    ).toBe(true);
    expect(
      isGatewayGuardrailNameUniqueConstraint({
        meta: { target: ["organization_id", "name"] },
      }),
    ).toBe(true);
    expect(
      isGatewayGuardrailNameUniqueConstraint({
        meta: { target: "gateway_guardrails_organization_id_name_key" },
      }),
    ).toBe(true);
  });

  it("does not match assignment uniques or an unknown target", () => {
    expect(
      isGatewayGuardrailNameUniqueConstraint({
        meta: { target: "gateway_guardrail_assignments_organization_key" },
      }),
    ).toBe(false);
    expect(
      isGatewayGuardrailNameUniqueConstraint({
        meta: { target: ["guardrail_id"] },
      }),
    ).toBe(false);
    expect(
      isGatewayGuardrailNameUniqueConstraint({
        meta: { target: ["name"] },
      }),
    ).toBe(false);
    expect(isGatewayGuardrailNameUniqueConstraint({})).toBe(false);
  });
});
