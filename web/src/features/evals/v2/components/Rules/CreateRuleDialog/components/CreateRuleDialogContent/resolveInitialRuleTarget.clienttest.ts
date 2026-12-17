import { EvalTargetObject } from "@langfuse/shared";
import { describe, expect, it } from "vitest";
import { resolveInitialRuleTarget } from "./resolveInitialRuleTarget";

describe("resolveInitialRuleTarget", () => {
  it("keeps a cloned session rule on Session only with session access", () => {
    const sessionClone = {
      initialTargetObject: EvalTargetObject.SESSION_TRANSCRIPT,
      traceEvalsAvailable: true,
    };

    expect(
      resolveInitialRuleTarget({
        ...sessionClone,
        sessionEvalsAvailable: true,
      }),
    ).toBe(EvalTargetObject.SESSION_TRANSCRIPT);
    expect(
      resolveInitialRuleTarget({
        ...sessionClone,
        sessionEvalsAvailable: false,
      }),
    ).toBe(EvalTargetObject.EVENT);
  });
});
