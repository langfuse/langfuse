// @vitest-environment node

import { describe, expect, it } from "vitest";
import { createSession } from "@/src/__tests__/fixtures/session-factory";

import {
  canAuthorDashboardBlocks,
  getContextualFeatureFlags,
  getFeaturePreviewOptOutFlag,
  parseFlags,
  parseFlagsWithOrganizationDefaults,
} from "./utils";
import { getOrganizationFeaturePreviewDefaults } from "./fns/getOrganizationFeaturePreviewDefaults";

describe("parseFlags", () => {
  it("defaults the unified preview on when v4 beta is available and honors opt-outs", () => {
    const context = { v4BetaEnabled: true };
    const optOut = getFeaturePreviewOptOutFlag("unifiedTraceSessionView");
    expect(parseFlags([], context).unifiedTraceSessionView).toBe(true);
    expect(
      parseFlags([], { v4BetaEnabled: false }).unifiedTraceSessionView,
    ).toBe(false);
    expect(parseFlags([optOut], context).unifiedTraceSessionView).toBe(false);
    expect(
      parseFlagsWithOrganizationDefaults([], [optOut], context)
        .unifiedTraceSessionView,
    ).toBe(false);
  });

  it.each(["sessionViewV2", "sessionViewV2Timeline"] as const)(
    "does not default the unified preview on after opting out of %s",
    (flag) => {
      const context = { v4BetaEnabled: true };
      const optOut = getFeaturePreviewOptOutFlag(flag);
      expect(parseFlags([optOut], context).unifiedTraceSessionView).toBe(false);
      expect(
        parseFlagsWithOrganizationDefaults([], [optOut], context)
          .unifiedTraceSessionView,
      ).toBe(false);
    },
  );

  it.each([
    { flag: "sessionViewV2" as const, expectedView: false },
    { flag: "sessionViewV2Timeline" as const, expectedView: true },
  ])(
    "honors an organization opt-out for $flag over personal opt-ins",
    ({ flag, expectedView }) => {
      const flags = parseFlagsWithOrganizationDefaults(
        ["sessionViewV2", "sessionViewV2Timeline"],
        [getFeaturePreviewOptOutFlag(flag)],
        { v4BetaEnabled: true },
      );
      expect(flags.sessionViewV2).toBe(expectedView);
      expect(flags.sessionViewV2Timeline).toBe(false);
    },
  );

  it("shows session organization defaults as on unless explicitly disabled", () => {
    expect(getOrganizationFeaturePreviewDefaults([])).toEqual([
      "sessionViewV2",
      "sessionViewV2Timeline",
      "unifiedTraceSessionView",
    ]);
    expect(
      getOrganizationFeaturePreviewDefaults([
        getFeaturePreviewOptOutFlag("sessionViewV2Timeline"),
      ]),
    ).toEqual(["sessionViewV2"]);
    expect(
      getOrganizationFeaturePreviewDefaults([
        getFeaturePreviewOptOutFlag("sessionViewV2"),
      ]),
    ).toEqual([]);
  });

  it.each(["traceTranscriptEvals"] as const)(
    "requires personal opt-in for %s and ignores organization defaults",
    (flag) => {
      const context = {
        v4BetaEnabled: true,
      };
      expect(
        parseFlagsWithOrganizationDefaults([], [flag], context)[flag],
      ).toBe(false);
      expect(parseFlags([flag], context)[flag]).toBe(true);
    },
  );

  it("enables both session previews by default for every user", () => {
    const flags = parseFlags([], {
      v4BetaEnabled: true,
    });

    expect(flags.sessionViewV2).toBe(true);
    expect(flags.sessionViewV2Timeline).toBe(true);
  });

  it("ignores legacy session preferences and organization defaults", () => {
    const flags = parseFlagsWithOrganizationDefaults(
      [
        "modernSession",
        "sessionTimeline",
        "feature-preview:modernSession:disabled",
        "feature-preview:sessionTimeline:disabled",
      ],
      ["modernSession", "sessionTimeline"],
      { v4BetaEnabled: true },
    );

    expect(flags.sessionViewV2).toBe(true);
    expect(flags.sessionViewV2Timeline).toBe(true);
  });

  it("does not default session previews on without the events-backed view", () => {
    const flags = parseFlags([], {
      v4BetaEnabled: false,
    });

    expect(flags.sessionViewV2).toBe(false);
    expect(flags.sessionViewV2Timeline).toBe(false);
  });

  it("honors a timeline opt-out without disabling the redesigned view", () => {
    const flags = parseFlags(
      [getFeaturePreviewOptOutFlag("sessionViewV2Timeline")],
      { v4BetaEnabled: true },
    );

    expect(flags.sessionViewV2).toBe(true);
    expect(flags.sessionViewV2Timeline).toBe(false);
  });

  it("enables the gateway flag only for allowlisted organizations", () => {
    expect(
      parseFlags([], {
        v4BetaEnabled: true,
        aiGatewayEnabled: true,
      }).aiGateway,
    ).toBe(true);
    expect(
      parseFlags(["aiGateway"], {
        v4BetaEnabled: true,
      }).aiGateway,
    ).toBe(false);
  });

  it("keeps an explicit preview opt-out scoped to that preview", () => {
    const flags = parseFlags(
      [getFeaturePreviewOptOutFlag("sessionViewV2"), "templateFlag"],
      {
        v4BetaEnabled: true,
      },
    );

    expect(flags.sessionViewV2).toBe(false);
    expect(flags.sessionViewV2Timeline).toBe(false);
    // Scoped to its own flag: the opt-out is a STRING match, so a matcher that
    // is too loose would take neighbouring flags down with it. A non-preview
    // flag stands in for that here, which keeps the guard alive no matter how
    // many previews the registry happens to hold.
    expect(flags.templateFlag).toBe(true);
  });

  it("honors an explicit opt-out for every user", () => {
    const flags = parseFlags(
      ["sessionViewV2", getFeaturePreviewOptOutFlag("sessionViewV2")],
      {
        v4BetaEnabled: true,
      },
    );

    expect(flags.sessionViewV2).toBe(false);
  });

  it("does not enable Session Timeline when Redesigned Session View is disabled", () => {
    const flags = parseFlags(
      ["sessionViewV2Timeline", getFeaturePreviewOptOutFlag("sessionViewV2")],
      {
        v4BetaEnabled: true,
      },
    );

    expect(flags.sessionViewV2Timeline).toBe(false);
  });

  it("applies organization defaults without overriding a global opt-out", () => {
    const enabled = parseFlagsWithOrganizationDefaults([], ["sessionViewV2"], {
      v4BetaEnabled: true,
    });
    const optedOut = parseFlagsWithOrganizationDefaults(
      [getFeaturePreviewOptOutFlag("sessionViewV2")],
      ["sessionViewV2"],
      { v4BetaEnabled: true },
    );

    expect(enabled.sessionViewV2).toBe(true);
    expect(optedOut.sessionViewV2).toBe(false);
  });

  it("does not apply a Session Timeline organization default when Redesigned Session View is disabled", () => {
    const flags = parseFlagsWithOrganizationDefaults(
      [getFeaturePreviewOptOutFlag("sessionViewV2")],
      ["sessionViewV2Timeline"],
      {
        v4BetaEnabled: true,
      },
    );

    expect(flags.sessionViewV2Timeline).toBe(false);
  });

  it("selects flags from only the active project organization", () => {
    const personalFlags = parseFlags(
      [getFeaturePreviewOptOutFlag("sessionViewV2")],
      {
        v4BetaEnabled: true,
      },
    );
    const enabledInFirstOrg = { ...personalFlags, sessionViewV2: true };
    const user = {
      featureFlags: personalFlags,
      organizations: [
        {
          id: "org-a",
          featureFlags: enabledInFirstOrg,
          projects: [{ id: "project-a" }],
        },
        {
          id: "org-b",
          featureFlags: personalFlags,
          projects: [{ id: "project-b" }],
        },
      ],
    };

    expect(
      getContextualFeatureFlags(user, { projectId: "project-a" })
        ?.sessionViewV2,
    ).toBe(true);
    expect(
      getContextualFeatureFlags(user, { projectId: "project-b" })
        ?.sessionViewV2,
    ).toBe(false);
    expect(
      getContextualFeatureFlags(user, { organizationId: "org-a" })
        ?.sessionViewV2,
    ).toBe(true);
  });
});

it.each(["author@example.com", "author@langfuse.com", "author@clickhouse.com"])(
  "requires a dashboard preview grant regardless of %s's email or Internal view",
  (email) => {
    const session = createSession({
      user: { email, featureFlags: parseFlags([], { v4BetaEnabled: false }) },
    });
    expect(canAuthorDashboardBlocks(session)).toBe(false);
    session.user.featureFlags.dashboardWidgets = true;
    session.user.featureFlags.internalFeatures = false;
    expect(canAuthorDashboardBlocks(session)).toBe(true);
    session.user.featureFlags.dashboardWidgets = false;
    expect(canAuthorDashboardBlocks(session)).toBe(false);
    session.environment.enableExperimentalFeatures = true;
    expect(canAuthorDashboardBlocks(session)).toBe(true);
    expect(canAuthorDashboardBlocks(null)).toBe(false);
  },
);

it("scopes dashboard preview defaults to the active organization and honors personal opt-out", () => {
  const context = { v4BetaEnabled: false };
  const personal = parseFlags([], context);
  const session = createSession({
    user: { email: "author@example.com", featureFlags: personal },
    organizations: [
      {
        id: "org-a",
        role: "OWNER",
        featureFlags: parseFlagsWithOrganizationDefaults(
          [],
          ["dashboardWidgets"],
          context,
        ),
        projects: [{ id: "project-a" }],
      },
      {
        id: "org-b",
        role: "OWNER",
        featureFlags: personal,
        projects: [{ id: "project-b" }],
      },
    ],
  });
  expect(canAuthorDashboardBlocks(session, "project-a")).toBe(true);
  expect(canAuthorDashboardBlocks(session, "project-b")).toBe(false);
  expect(canAuthorDashboardBlocks(session)).toBe(false);
  session.user.organizations[0].featureFlags =
    parseFlagsWithOrganizationDefaults(
      [getFeaturePreviewOptOutFlag("dashboardWidgets")],
      ["dashboardWidgets"],
      context,
    );
  expect(canAuthorDashboardBlocks(session, "project-a")).toBe(false);
});
