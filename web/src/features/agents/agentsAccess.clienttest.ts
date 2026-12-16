// @vitest-environment node

import { describe, expect, it } from "vitest";
import { createSession } from "@/src/__tests__/fixtures/session-factory";
import { testFeatureFlags } from "@/src/__tests__/fixtures/feature-flags";
import { canViewAgents, shouldDiscardAgentNames } from "./agentsAccess";

describe("employee Agents access", () => {
  it("retains names through route hydration but discards them after sign-out or confirmed denial", () => {
    const access = {
      status: "authenticated" as const,
      ready: false,
      projectId: "project-1",
      allowed: false,
    };
    expect(shouldDiscardAgentNames(access)).toBe(false);
    expect(shouldDiscardAgentNames({ ...access, ready: true })).toBe(true);
    expect(
      shouldDiscardAgentNames({ ...access, ready: true, allowed: true }),
    ).toBe(false);
    expect(
      shouldDiscardAgentNames({ ...access, status: "unauthenticated" }),
    ).toBe(true);
  });
  it("requires employee eligibility, Internal View, effective v4 and tracing permission together", () => {
    const session = createSession({
      user: {
        email: "gallery@langfuse.com",
        v4BetaEnabled: true,
        featureFlags: testFeatureFlags({ internalFeatures: true }),
      },
      environment: { enableExperimentalFeatures: true, v4WriteMode: "dual" },
      organizations: [
        { id: "org-1", role: "VIEWER", projects: [{ id: "project-1" }] },
      ],
    });
    expect(canViewAgents(session, "project-1")).toBe(true);
    expect(canViewAgents(null, "project-1")).toBe(false);
    expect(canViewAgents(session, undefined)).toBe(false);
    expect(canViewAgents(session, "other-project")).toBe(false);

    session.user.email = "GALLERY@CLICKHOUSE.COM";
    expect(canViewAgents(session, "project-1")).toBe(true);
    for (const email of [
      "gallery@example.org",
      "gallery@sub.langfuse.com",
      "gallery@clickhouse.com.example.org",
    ]) {
      session.user.email = email;
      expect(canViewAgents(session, "project-1")).toBe(false);
    }
    session.user.email = "gallery@langfuse.com";
    session.user.featureFlags.internalFeatures = false;
    expect(canViewAgents(session, "project-1")).toBe(false);
    session.user.featureFlags.internalFeatures = true;
    session.user.v4BetaEnabled = false;
    expect(canViewAgents(session, "project-1")).toBe(false);
    session.user.v4BetaEnabled = true;
    session.user.organizations[0]!.projects[0]!.forceV3Experience = true;
    expect(canViewAgents(session, "project-1")).toBe(false);
    session.user.organizations[0]!.projects[0]!.forceV3Experience = false;
    session.environment.v4WriteMode = "legacy";
    expect(canViewAgents(session, "project-1")).toBe(false);
    session.environment.v4WriteMode = "dual";
    session.policies = [[]];
    expect(canViewAgents(session, "project-1")).toBe(false);
  });
});
