import { describe, expect, it } from "vitest";
import {
  diffTopicRuns,
  resolveBaselineRun,
  type TopicRun,
} from "./topic-run-diff";

const run = (id: string, day: number, hour = 4): TopicRun => ({
  id,
  startedAt: new Date(2026, 11, day, hour),
  kind: hour === 4 ? "nightly" : "online",
  unassignedCount: 0,
});
const runs = [
  run("d1", 1),
  run("d3", 3),
  run("d5", 5),
  run("d5-online", 5, 16),
  run("d7", 7),
];

describe("resolveBaselineRun", () => {
  it("takes the latest run at or before the range start, else the oldest earlier run", () => {
    expect(resolveBaselineRun(runs, "d7", { range: "last1Day" })?.id).toBe(
      "d5-online",
    );
    // No run is 14 days old, so the oldest one stands in.
    expect(resolveBaselineRun(runs, "d7", { range: "last14Days" })?.id).toBe(
      "d1",
    );
    // A custom range starts at its own `from`, not counted back from the active run.
    expect(
      resolveBaselineRun(runs, "d7", {
        from: new Date(2026, 11, 5, 12),
        to: new Date(2026, 11, 7),
      })?.id,
    ).toBe("d5");
    expect(resolveBaselineRun(runs, "d1", { range: "last1Day" })).toBeNull();
  });
});

describe("diffTopicRuns", () => {
  it("classifies changes against the baseline and dates disappeared topics", () => {
    const topic = (id: string, counts: number[], splitFrom?: string) => ({
      id,
      name: id,
      description: "",
      counts: Object.fromEntries(runs.map((entry, i) => [entry.id, counts[i]])),
      splitFrom,
    });
    const { topics, disappeared } = diffTopicRuns(
      {
        runs,
        topics: [
          topic("new", [0, 0, 0, 4, 9]),
          topic("split", [0, 0, 5, 6, 7], "parent"),
          topic("growing", [10, 10, 10, 10, 11]),
          topic("steady", [10, 10, 10, 10, 10.9]),
          topic("shrinking", [10, 9, 8, 8, 9]),
          topic("gone", [6, 3, 2, 0, 0]),
        ],
      },
      runs,
      "d7",
      "d1",
    );
    expect(
      Object.fromEntries(topics.map((diff) => [diff.topicId, diff.status])),
    ).toEqual({
      new: "new",
      split: "split",
      growing: "growing",
      steady: "steady",
      shrinking: "shrinking",
    });
    expect(disappeared).toEqual([
      expect.objectContaining({
        topicId: "gone",
        baselineCount: 6,
        lastSeen: runs[2],
        disappearedAt: runs[3],
      }),
    ]);
  });
});
