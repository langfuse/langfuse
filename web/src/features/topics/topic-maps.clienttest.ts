import { describe, expect, it } from "vitest";
import {
  failedTopicFacetIds,
  nextQueryAfterTopicMapDelete,
  resolveTopicMapSelection,
  topicMapQuery,
  topicNextRefitLabel,
  topicRuleFacetFailure,
  topicRuleFreshness,
  type TopicMapsOverview,
  type TopicRuleMap,
} from "./topic-maps";
import { topicRuleStatus } from "./TopicMapStrip";

const overview = {
  rules: [{ id: "support" }, { id: "checkout" }],
  analyses: [{ id: "refunds" }],
} as unknown as TopicMapsOverview;

describe("topicMapQuery", () => {
  it("encodes live maps and snapshots with public API map IDs", () => {
    expect(topicMapQuery({ kind: "rule", id: "support" })).toEqual({
      map: "live_support",
    });
    expect(topicMapQuery({ kind: "analysis", id: "refunds" })).toEqual({
      map: "snapshot_refunds",
    });
  });
});

describe("resolveTopicMapSelection", () => {
  it("opens the first rule without a map in the URL", () => {
    expect(resolveTopicMapSelection(overview, undefined)).toEqual({
      kind: "rule",
      id: "support",
    });
  });

  it("keeps a known live map and snapshot in the canonical format", () => {
    expect(resolveTopicMapSelection(overview, "live_checkout")).toEqual({
      kind: "rule",
      id: "checkout",
    });
    expect(resolveTopicMapSelection(overview, "snapshot_refunds")).toEqual({
      kind: "analysis",
      id: "refunds",
    });
  });

  it("keeps a known live map and snapshot in the deprecated colon format", () => {
    expect(resolveTopicMapSelection(overview, "rule:checkout")).toEqual({
      kind: "rule",
      id: "checkout",
    });
    expect(resolveTopicMapSelection(overview, "analysis:refunds")).toEqual({
      kind: "analysis",
      id: "refunds",
    });
  });

  it("falls back to the first rule for a deleted map", () => {
    expect(resolveTopicMapSelection(overview, "snapshot_gone")).toEqual({
      kind: "rule",
      id: "support",
    });
  });

  it("falls back to the first snapshot when no live maps remain", () => {
    const snapshotsOnly = {
      rules: [],
      analyses: [{ id: "refunds" }],
    } as unknown as TopicMapsOverview;
    expect(resolveTopicMapSelection(snapshotsOnly, "live_deleted")).toEqual({
      kind: "analysis",
      id: "refunds",
    });
  });
});

describe("topicNextRefitLabel", () => {
  it("estimates the next nightly refit a whole number of days after the last", () => {
    const last = Date.parse("2026-11-17T04:12:00.000Z");
    expect(
      topicNextRefitLabel(new Date(last).toISOString(), last + 25 * 3_600_000),
    ).toBe("in about 23 hours");
  });
});

describe("nextQueryAfterTopicMapDelete", () => {
  it("clears executionId for a deleted snapshot even when another map is selected", () => {
    expect(
      nextQueryAfterTopicMapDelete(
        { projectId: "p", map: "live_support", executionId: "snap-1" },
        { kind: "analysis", id: "snap-1" },
      ),
    ).toEqual({ projectId: "p", map: "live_support" });
  });

  it("clears both map and executionId when deleting the selected snapshot", () => {
    expect(
      nextQueryAfterTopicMapDelete(
        { projectId: "p", map: "snapshot_snap-1", executionId: "snap-1" },
        { kind: "analysis", id: "snap-1" },
      ),
    ).toEqual({ projectId: "p" });
  });

  it("clears deprecated colon-formatted map params when deleting the selected map or snapshot", () => {
    expect(
      nextQueryAfterTopicMapDelete(
        { projectId: "p", map: "analysis:snap-1", executionId: "snap-1" },
        { kind: "analysis", id: "snap-1" },
      ),
    ).toEqual({ projectId: "p" });
    expect(
      nextQueryAfterTopicMapDelete(
        { projectId: "p", map: "rule:support" },
        { kind: "rule", id: "support" },
      ),
    ).toEqual({ projectId: "p" });
  });

  it("returns null when the URL does not reference the deleted map", () => {
    expect(
      nextQueryAfterTopicMapDelete(
        { projectId: "p", map: "live_support" },
        { kind: "rule", id: "checkout" },
      ),
    ).toBeNull();
  });
});

describe("per-facet refit freshness and failures", () => {
  const now = Date.parse("2026-11-17T06:15:00.000Z");
  const twoHoursAgo = "2026-11-17T04:15:00.000Z";
  const oneDayAgo = "2026-11-16T04:15:00.000Z";

  const makeRule = (overrides: Partial<TopicRuleMap> = {}): TopicRuleMap => ({
    id: "rule-1",
    projectId: "project",
    name: "All traces",
    filter: [],
    sampling: 1,
    facetIds: ["intent", "issues", "quality"],
    enabled: true,
    createdAt: "2026-10-01T00:00:00.000Z",
    updatedAt: "2026-10-01T00:00:00.000Z",
    lastRefitAt: twoHoursAgo,
    facetRefits: {
      intent: { lastRefitAt: twoHoursAgo, lastFailure: null },
      issues: {
        lastRefitAt: oneDayAgo,
        lastFailure: {
          failedAt: twoHoursAgo,
          error: "The model returned no usable structured output.",
        },
      },
      quality: {
        lastRefitAt: null,
        lastFailure: {
          failedAt: twoHoursAgo,
          error: "Provider error.",
        },
      },
    },
    refresh: { availableAt: null, running: false },
    ...overrides,
  });

  it("uses each facet's own lastRefitAt instead of the rule-level max", () => {
    const rule = makeRule();
    expect(topicRuleFreshness(rule, now, "intent")).toBe("Updated 2h ago");
    expect(topicRuleFreshness(rule, now, "issues")).toBe("Updated 1d ago");
    expect(topicRuleStatus(rule, now, true, "issues")).toBe("Updated 1d ago");
    // A facet that has never completed and whose latest refit failed does not
    // show the sibling facet's timestamp or claim clustering is pending.
    expect(topicRuleFreshness(rule, now, "quality")).toBe("");
    expect(topicRuleStatus(rule, now, false, "quality")).toBe("");
  });

  it("reports per-facet failures only on active, idle rules", () => {
    const rule = makeRule();
    expect(topicRuleFacetFailure(rule, "intent")).toBeNull();
    expect(topicRuleFacetFailure(rule, "issues")).toEqual({
      failedAt: twoHoursAgo,
      error: "The model returned no usable structured output.",
    });
    expect([...failedTopicFacetIds(rule)]).toEqual(["issues", "quality"]);

    const refreshing = makeRule({
      refresh: { availableAt: null, running: true },
    });
    expect(topicRuleStatus(refreshing, now, true, "issues")).toBe(
      "Refreshing map…",
    );
    expect(topicRuleFacetFailure(refreshing, "issues")).toBeNull();
    expect(failedTopicFacetIds(refreshing).size).toBe(0);

    const paused = makeRule({ enabled: false });
    expect(topicRuleStatus(paused, now, true, "issues")).toBe(
      "Paused · map frozen",
    );
    expect(topicRuleFacetFailure(paused, "issues")).toBeNull();
    expect(failedTopicFacetIds(paused).size).toBe(0);
  });
});
