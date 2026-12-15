import { entitlementAccess } from "@langfuse/shared";
import { describe, expect, it } from "vitest";

import { locks } from "@/src/features/plan-locks/constants/locks";
import { resolveLock } from "@/src/features/plan-locks/fns/resolveLock";

const owner = { canAct: true, canBill: true };
const member = { canAct: true, canBill: false };
const hobbyQueues =
  entitlementAccess["cloud:hobby"].entitlementLimits["annotation-queue-count"];
const hobbyDays =
  entitlementAccess["cloud:hobby"].entitlementLimits["data-access-days"];

describe("resolveLock", () => {
  it("reads as a role lock when the role can't act, whatever the plan", () => {
    expect(
      resolveLock({
        rule: locks["project-roles"],
        plan: "cloud:hobby",
        canAct: false,
        canBill: false,
      }),
    ).toEqual({ kind: "role" });
  });

  it("offers an Owner the upgrade and anyone else the owner, for a missing feature", () => {
    const input = {
      rule: locks["project-roles"],
      plan: "cloud:hobby" as const,
    };
    expect(resolveLock({ ...input, ...owner })).toEqual({
      kind: "plan",
      liftingPlan: "cloud:team",
      via: "upgrade",
    });
    expect(resolveLock({ ...input, ...member })).toMatchObject({
      via: "askOwner",
    });
  });

  it("sends Enterprise-only features to sales, for Owners too", () => {
    expect(
      resolveLock({ rule: locks["audit-logs"], plan: "cloud:pro", ...owner }),
    ).toMatchObject({ liftingPlan: "cloud:enterprise", via: "talkToUs" });
  });

  it("names the plan a feature is sold on, while the plan with it still opens it", () => {
    expect(
      resolveLock({ rule: locks["admin-api"], plan: "cloud:hobby", ...owner }),
    ).toMatchObject({ liftingPlan: "cloud:enterprise", via: "talkToUs" });
    expect(
      resolveLock({ rule: locks["admin-api"], plan: "cloud:team", ...owner }),
    ).toEqual({ kind: "open" });
  });

  it("sends a plan the Langfuse team set by hand to us, since the plan picker can't change it", () => {
    expect(
      resolveLock({
        rule: locks["project-roles"],
        plan: "cloud:hobby",
        ...owner,
        hasManualPlan: true,
      }),
    ).toMatchObject({ liftingPlan: "cloud:team", via: "talkToUs" });
  });

  it("is open when the plan has the feature", () => {
    expect(
      resolveLock({
        rule: locks["project-roles"],
        plan: "cloud:team",
        ...owner,
      }),
    ).toEqual({ kind: "open" });
  });

  it("shows usage below a count limit and locks at it", () => {
    if (hobbyQueues === false) throw new Error("Hobby limits queues");
    const input = {
      rule: locks["annotation-queues"],
      plan: "cloud:hobby" as const,
      ...owner,
    };
    expect(resolveLock({ ...input, used: hobbyQueues - 1 })).toEqual({
      kind: "usage",
      used: hobbyQueues - 1,
      max: hobbyQueues,
    });
    expect(resolveLock({ ...input, used: hobbyQueues })).toEqual({
      kind: "plan",
      liftingPlan: "cloud:core",
      via: "upgrade",
      limit: { used: hobbyQueues, max: hobbyQueues },
    });
  });

  it("locks a range only past the plan's history", () => {
    if (hobbyDays === false) throw new Error("Hobby limits history");
    const input = {
      rule: locks["data-history"],
      plan: "cloud:hobby" as const,
      ...owner,
    };
    expect(resolveLock({ ...input, used: hobbyDays })).toEqual({
      kind: "open",
    });
    expect(resolveLock({ ...input, used: hobbyDays + 1 })).toMatchObject({
      kind: "plan",
      liftingPlan: "cloud:core",
    });
  });

  it("names the plan that keeps the whole range, not the next one up", () => {
    expect(
      resolveLock({
        rule: locks["data-history"],
        plan: "cloud:hobby",
        ...owner,
        used: 365,
      }),
    ).toMatchObject({ kind: "plan", liftingPlan: "cloud:pro" });
  });

  it("is open while usage is loading", () => {
    expect(
      resolveLock({
        rule: locks["annotation-queues"],
        plan: "cloud:hobby",
        ...owner,
      }),
    ).toEqual({ kind: "open" });
  });

  it("names no plan off Cloud", () => {
    expect(
      resolveLock({ rule: locks["project-roles"], plan: "oss", ...owner }),
    ).toEqual({ kind: "unavailable" });
  });
});
