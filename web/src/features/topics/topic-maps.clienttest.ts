import { describe, expect, it } from "vitest";
import {
  SNAPSHOT_DEFAULT_SUMMARIZE,
  snapshotSummarizeCount,
} from "./SnapshotDialogView";
import {
  nextQueryAfterTopicMapDelete,
  resolveTopicMapSelection,
  topicMapQuery,
  topicNextRefitLabel,
  type TopicMapsOverview,
} from "./topic-maps";

const overview = {
  rules: [{ id: "support" }, { id: "checkout" }],
  analyses: [{ id: "refunds" }],
} as unknown as TopicMapsOverview;

it("limits only new snapshot summaries, even when the remaining count is unknown", () => {
  const preview = {
    summarizedCount: 80,
    unsummarizedCount: null,
    minimumTraceCount: 100,
    smallSampleMinimumTraceCount: 10,
  };
  expect(snapshotSummarizeCount(SNAPSHOT_DEFAULT_SUMMARIZE, preview, 35)).toBe(
    35,
  );
  expect(
    snapshotSummarizeCount(
      { ...SNAPSHOT_DEFAULT_SUMMARIZE, enabled: false },
      preview,
      35,
    ),
  ).toBe(0);
  expect(
    snapshotSummarizeCount(
      SNAPSHOT_DEFAULT_SUMMARIZE,
      { ...preview, unsummarizedCount: 15 },
      35,
    ),
  ).toBe(15);
});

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
