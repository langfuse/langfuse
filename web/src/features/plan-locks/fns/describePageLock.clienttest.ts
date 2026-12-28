import { describe, expect, it } from "vitest";

import { describePageLock } from "@/src/features/plan-locks/fns/describePageLock";

describe("describePageLock", () => {
  it("gives an owner the upgrade to the lifting plan and the feature's docs", () => {
    expect(
      describePageLock({
        id: "admin-api",
        state: { kind: "plan", liftingPlan: "cloud:team", via: "upgrade" },
        organizationId: "org-1",
      }),
    ).toMatchObject({
      title: "Automate your organization with the Admin API",
      nextStep: {
        type: "link",
        text: "Upgrade to Pro + Teams",
        href: "/organization/org-1/settings/billing?plans=open&source=lock&plan=team&lock=admin-api",
      },
      learnMore: {
        href: "https://langfuse.com/docs/administration/scim-and-org-api?ref=app-plan-lock",
      },
    });
  });

  it("tells anyone else to ask an owner, with no link", () => {
    expect(
      describePageLock({
        id: "groups",
        state: { kind: "plan", liftingPlan: "cloud:team", via: "askOwner" },
        organizationId: "org-1",
      })?.nextStep,
    ).toEqual({
      type: "note",
      text: "Ask an owner to upgrade to Pro + Teams.",
    });
  });

  it("sends Enterprise features to sales", () => {
    expect(
      describePageLock({
        id: "audit-logs",
        state: {
          kind: "plan",
          liftingPlan: "cloud:enterprise",
          via: "talkToUs",
        },
        organizationId: "org-1",
      }),
    ).toMatchObject({
      nextStep: { type: "link", text: "Talk to sales" },
    });
  });

  it("has no page for a limit", () => {
    expect(
      describePageLock({
        id: "annotation-queues",
        state: { kind: "plan", liftingPlan: "cloud:core", via: "upgrade" },
        organizationId: "org-1",
      }),
    ).toBeNull();
  });
});
