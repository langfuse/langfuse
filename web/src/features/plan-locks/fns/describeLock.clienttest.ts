import { describe, expect, it } from "vitest";

import { describeLock } from "@/src/features/plan-locks/fns/describeLock";

describe("describeLock", () => {
  it("leads a limit with what was used, then how to get more", () => {
    expect(
      describeLock({
        id: "alerts",
        plan: "cloud:hobby",
        state: {
          kind: "plan",
          liftingPlan: "cloud:core",
          via: "upgrade",
          limit: { used: 2, max: 2 },
        },
      }),
    ).toEqual({
      lines: [
        "You've used all 2 alerts on Hobby. To create more, upgrade to Core for 20 alerts.",
      ],
      action: { kind: "upgrade", label: "Upgrade to Core" },
    });
  });

  it("says 'your only' for a limit of one", () => {
    expect(
      describeLock({
        id: "annotation-queues",
        plan: "cloud:hobby",
        state: {
          kind: "plan",
          liftingPlan: "cloud:core",
          via: "upgrade",
          limit: { used: 1, max: 1 },
        },
      }).lines,
    ).toEqual([
      "You've used your only queue on Hobby. To create more, upgrade to Core for 3 queues.",
    ]);
  });

  it("asks anyone but an owner to ask an owner, with no button", () => {
    expect(
      describeLock({
        id: "annotation-queues",
        plan: "cloud:core",
        state: {
          kind: "plan",
          liftingPlan: "cloud:pro",
          via: "askOwner",
          limit: { used: 3, max: 3 },
        },
      }),
    ).toEqual({
      lines: [
        "You've used all 3 queues on Core. To create more, ask an owner to upgrade to Pro.",
      ],
      action: undefined,
    });
  });

  it("sends a limit that only Enterprise lifts to sales, naming the gain", () => {
    expect(
      describeLock({
        id: "alerts",
        plan: "cloud:pro",
        state: {
          kind: "plan",
          liftingPlan: "cloud:enterprise",
          via: "talkToUs",
          limit: { used: 50, max: 50 },
        },
      }),
    ).toEqual({
      lines: [
        "You've used all 50 alerts on Pro. To create more, talk to sales about Enterprise for 100 alerts.",
      ],
      action: { kind: "talkToUs", label: "Talk to sales" },
    });
  });

  it("sends a limit no plan lifts to support", () => {
    expect(
      describeLock({
        id: "alerts",
        plan: "cloud:enterprise",
        state: { kind: "unavailable", limit: { used: 100, max: 100 } },
      }),
    ).toEqual({
      lines: [
        "You've used all 100 alerts on Enterprise. To create more, contact support.",
      ],
      action: { kind: "contactSupport", label: "Contact support" },
    });
  });

  it("says what history the plan keeps and how to see further back", () => {
    expect(
      describeLock({
        id: "data-history",
        plan: "cloud:hobby",
        state: {
          kind: "plan",
          liftingPlan: "cloud:pro",
          via: "upgrade",
          limit: { used: 365, max: 30 },
        },
      }).lines,
    ).toEqual([
      "Hobby keeps 30 days of history, so this shows the last 30 days. To see further back, upgrade to Pro for 3 years.",
    ]);
  });

  it("names a feature's plan, then what the user can do, with its docs", () => {
    expect(
      describeLock({
        id: "blob-exports",
        plan: "cloud:hobby",
        state: { kind: "plan", liftingPlan: "cloud:team", via: "upgrade" },
      }),
    ).toEqual({
      lines: [
        "Scheduled exports are a Pro + Teams feature. Send your traces to your own S3, Azure or Google Cloud bucket on a schedule.",
      ],
      action: { kind: "upgrade", label: "Upgrade to Pro + Teams" },
      learnMore:
        "https://langfuse.com/docs/api-and-data-platform/features/export-to-blob-storage",
    });
  });

  it("uses 'an' before Enterprise and sends its features to sales", () => {
    const { lines, action } = describeLock({
      id: "external-media",
      plan: "cloud:pro",
      state: { kind: "plan", liftingPlan: "cloud:enterprise", via: "talkToUs" },
    });
    expect(lines[0]).toMatch(/^External media is an Enterprise feature\./);
    expect(action).toEqual({ kind: "talkToUs", label: "Talk to sales" });
  });

  it("tells anyone but an owner that only an owner can upgrade a feature", () => {
    expect(
      describeLock({
        id: "project-roles",
        plan: "cloud:hobby",
        state: { kind: "plan", liftingPlan: "cloud:team", via: "askOwner" },
      }).lines,
    ).toEqual([
      "Project roles are a Pro + Teams feature. Give each person access to only their projects.",
      "Only an owner can upgrade.",
    ]);
  });

  it("names the role's limit, not a plan, for a role lock", () => {
    expect(
      describeLock({
        id: "alerts",
        plan: "cloud:team",
        state: { kind: "role" },
      }),
    ).toEqual({
      lines: [
        "Your role can't create alerts. Ask an admin to change your role.",
      ],
    });
  });

  it("shows usage below the limit", () => {
    expect(
      describeLock({
        id: "annotation-queues",
        plan: "cloud:core",
        state: { kind: "usage", used: 2, max: 3 },
      }).lines,
    ).toEqual(["2 of 3 queues on Core"]);
  });

  it("keeps the licence line off Cloud", () => {
    expect(
      describeLock({
        id: "audit-logs",
        plan: "oss",
        state: { kind: "unavailable" },
      }).lines,
    ).toEqual(["This feature is not available in your current plan."]);
  });
});
