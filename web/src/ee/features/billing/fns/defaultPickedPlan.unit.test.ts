import { describe, expect, it } from "vitest";

import { defaultPickedPlan } from "./defaultPickedPlan";

describe("defaultPickedPlan", () => {
  it("opens on the next plan up", () => {
    expect(defaultPickedPlan("cloud:hobby", null)).toBe("cloud:core");
    expect(defaultPickedPlan("cloud:pro", null)).toBe("cloud:team");
  });

  it("opens on a linked plan above the current one", () => {
    expect(defaultPickedPlan("cloud:hobby", null, "cloud:team")).toBe(
      "cloud:team",
    );
  });

  it("ignores a linked plan at or below the current one, and under a pending change", () => {
    expect(defaultPickedPlan("cloud:pro", null, "cloud:core")).toBe(
      "cloud:team",
    );
    expect(
      defaultPickedPlan("cloud:pro", { kind: "cancel" }, "cloud:team"),
    ).toBe("cloud:pro");
  });

  it("opens on the current plan on the top plan or with a change pending", () => {
    expect(defaultPickedPlan("cloud:enterprise", null)).toBe(
      "cloud:enterprise",
    );
    expect(defaultPickedPlan("cloud:pro", { kind: "cancel" })).toBe(
      "cloud:pro",
    );
  });
});
