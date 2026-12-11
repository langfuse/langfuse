// @vitest-environment node

import { describe, expect, it } from "vitest";
import { resolveTraceScope } from "./resolveTraceScope";

describe("resolveTraceScope", () => {
  const sessionScope = {
    isV4: true,
    isProjectMember: true,
    sessionId: "session-1",
    aggregation: "session",
    context: "fullscreen" as const,
  };

  it("enables session scope for project members on the v4 read path", () => {
    expect(resolveTraceScope(sessionScope)).toEqual({
      showScopeToggle: true,
      canSelectSession: true,
      isSessionScope: true,
    });
    expect(resolveTraceScope({ ...sessionScope, context: "peek" })).toEqual({
      showScopeToggle: true,
      canSelectSession: true,
      isSessionScope: true,
    });
  });

  it("keeps legacy traces in trace scope", () => {
    expect(resolveTraceScope({ ...sessionScope, isV4: false })).toEqual({
      showScopeToggle: false,
      canSelectSession: false,
      isSessionScope: false,
    });
  });

  it("does not select a session without access, an id, or in annotation", () => {
    for (const overrides of [
      { isProjectMember: false },
      { sessionId: null },
      { context: "annotation" as const },
    ]) {
      expect(resolveTraceScope({ ...sessionScope, ...overrides })).toEqual({
        showScopeToggle: true,
        canSelectSession: false,
        isSessionScope: false,
      });
    }
  });

  it("defaults to trace scope unless session aggregation is selected", () => {
    expect(
      resolveTraceScope({ ...sessionScope, aggregation: "trace" }),
    ).toEqual({
      showScopeToggle: true,
      canSelectSession: true,
      isSessionScope: false,
    });
  });
});
