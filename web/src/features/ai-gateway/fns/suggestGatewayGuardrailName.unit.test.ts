import { describe, expect, it } from "vitest";
import { suggestGatewayGuardrailName } from "./suggestGatewayGuardrailName";

describe("suggestGatewayGuardrailName", () => {
  it("keeps the template name when no guardrail has taken it", () => {
    expect(suggestGatewayGuardrailName("PII", ["Custom regex"])).toBe("PII");
  });

  it("appends the first free numeric suffix, ignoring case", () => {
    expect(
      suggestGatewayGuardrailName("Custom regex", [
        "custom regex",
        "Custom regex 3",
      ]),
    ).toBe("Custom regex 2");
  });
});
