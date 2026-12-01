import { describe, expect, it } from "vitest";
import {
  nextQueryAfterTopicMapDelete,
  resolveTopicMapSelection,
  shouldInvalidateTopicQueryAfterDelete,
  topicNextRefitLabel,
  type TopicMapsOverview,
} from "./topic-maps";

const overview = {
  rules: [{ id: "support" }, { id: "checkout" }],
  analyses: [{ id: "refunds" }],
} as unknown as TopicMapsOverview;

describe("resolveTopicMapSelection", () => {
  it("opens the first rule without a map in the URL", () => {
    expect(resolveTopicMapSelection(overview, undefined)).toEqual({
      kind: "rule",
      id: "support",
    });
  });

  it("keeps a known analysis", () => {
    expect(resolveTopicMapSelection(overview, "analysis:refunds")).toEqual({
      kind: "analysis",
      id: "refunds",
    });
  });

  it("falls back to the first rule for a deleted map", () => {
    expect(resolveTopicMapSelection(overview, "analysis:gone")).toEqual({
      kind: "rule",
      id: "support",
    });
  });

  it("falls back to the first snapshot when no live maps remain", () => {
    const snapshotsOnly = {
      rules: [],
      analyses: [{ id: "refunds" }],
    } as unknown as TopicMapsOverview;
    expect(resolveTopicMapSelection(snapshotsOnly, "rule:deleted")).toEqual({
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

describe("shouldInvalidateTopicQueryAfterDelete", () => {
  it("skips run-scoped map queries and queries referencing the deleted id", () => {
    expect(
      shouldInvalidateTopicQueryAfterDelete(
        [["topics", "map"], { input: { projectId: "p", runId: "run-1" } }],
        "rule-1",
      ),
    ).toBe(false);
    expect(
      shouldInvalidateTopicQueryAfterDelete(
        [
          ["topics", "mapMatches"],
          { input: { projectId: "p", runId: "run-1" } },
        ],
        "rule-1",
      ),
    ).toBe(false);
    expect(
      shouldInvalidateTopicQueryAfterDelete(
        [
          ["topics", "currentResults"],
          { input: { projectId: "p", ruleId: "rule-1" } },
        ],
        "rule-1",
      ),
    ).toBe(false);
    expect(
      shouldInvalidateTopicQueryAfterDelete(
        [["topics", "maps"], { input: { projectId: "p" } }],
        "rule-1",
      ),
    ).toBe(true);
    expect(
      shouldInvalidateTopicQueryAfterDelete(
        [
          ["topics", "currentResults"],
          { input: { projectId: "p", ruleId: "rule-2" } },
        ],
        "rule-1",
      ),
    ).toBe(true);
  });
});

describe("nextQueryAfterTopicMapDelete", () => {
  it("clears executionId for a deleted snapshot even when another map is selected", () => {
    expect(
      nextQueryAfterTopicMapDelete(
        { projectId: "p", map: "rule:support", executionId: "snap-1" },
        { kind: "analysis", id: "snap-1" },
      ),
    ).toEqual({ projectId: "p", map: "rule:support" });
  });

  it("clears both map and executionId when deleting the selected snapshot", () => {
    expect(
      nextQueryAfterTopicMapDelete(
        { projectId: "p", map: "analysis:snap-1", executionId: "snap-1" },
        { kind: "analysis", id: "snap-1" },
      ),
    ).toEqual({ projectId: "p" });
  });

  it("returns null when the URL does not reference the deleted map", () => {
    expect(
      nextQueryAfterTopicMapDelete(
        { projectId: "p", map: "rule:support" },
        { kind: "rule", id: "checkout" },
      ),
    ).toBeNull();
  });
});
