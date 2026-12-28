import { EvalTargetObject } from "@langfuse/shared";
import { describe, expect, it } from "vitest";

import { resolveInitialRuleTarget } from "./resolveInitialRuleTarget";

describe("resolveInitialRuleTarget", () => {
  it("opens a requested session scope only with session evals", () => {
    const request = {
      requestedTargetObject: EvalTargetObject.SESSION_TRANSCRIPT,
      traceEvalsAvailable: true,
    };

    expect(
      resolveInitialRuleTarget({ ...request, sessionEvalsAvailable: true }),
    ).toBe(EvalTargetObject.SESSION_TRANSCRIPT);
    expect(
      resolveInitialRuleTarget({ ...request, sessionEvalsAvailable: false }),
    ).toBe(EvalTargetObject.EVENT);
  });
});
