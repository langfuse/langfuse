import { describe, expect, it } from "vitest";

import {
  capabilitiesFromStates,
  getCapabilityState,
} from "@/src/features/model-registry/capabilityState";

describe("capability states", () => {
  it("tells a missing key (unknown) from an explicit false (not supported)", () => {
    const capabilities = { tools: true, vision: false };
    expect(getCapabilityState(capabilities, "tools")).toBe("supported");
    expect(getCapabilityState(capabilities, "vision")).toBe("unsupported");
    expect(getCapabilityState(capabilities, "jsonMode")).toBe("unknown");
  });

  it("saves only what was decided, so unknown stays a missing key", () => {
    const saved = capabilitiesFromStates({
      tools: "supported",
      vision: "unsupported",
      jsonMode: "unknown",
      reasoning: "unknown",
    });
    expect(saved).toEqual({ tools: true, vision: false });
    expect("jsonMode" in saved).toBe(false);
  });
});
