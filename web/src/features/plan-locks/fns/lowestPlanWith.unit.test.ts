import { describe, expect, it } from "vitest";

import { locks } from "@/src/features/plan-locks/constants/locks";
import { lowestPlanWith } from "@/src/features/plan-locks/fns/lowestPlanWith";

describe("lowestPlanWith", () => {
  it("names the cheapest plan above the current one that has the feature", () => {
    expect(lowestPlanWith(locks["project-roles"], "cloud:hobby")).toBe(
      "cloud:team",
    );
    expect(lowestPlanWith(locks["data-retention"], "cloud:core")).toBe(
      "cloud:pro",
    );
  });

  it("names the cheapest plan with a higher limit, skipping plans with the same one", () => {
    expect(lowestPlanWith(locks["annotation-queues"], "cloud:core")).toBe(
      "cloud:pro",
    );
    expect(lowestPlanWith(locks.alerts, "cloud:pro")).toBe("cloud:enterprise");
  });

  it("names a plan with room for one more than is used, when over the limit", () => {
    expect(lowestPlanWith(locks["annotation-queues"], "cloud:hobby", 10)).toBe(
      "cloud:pro",
    );
    expect(lowestPlanWith(locks["annotation-queues"], "cloud:hobby", 1)).toBe(
      "cloud:core",
    );
  });

  it("names nothing on the top plan", () => {
    expect(lowestPlanWith(locks.alerts, "cloud:enterprise")).toBeNull();
  });
});
