import { describe, expect, it } from "vitest";
import { completeLinkageGroups } from "./mergeJudge";

describe("completeLinkageGroups", () => {
  it("merges only groups whose every pair is approved, never a chain", () => {
    const groups = completeLinkageGroups([
      { a: "A", b: "B", score: 5 },
      { a: "B", b: "C", score: 4 }, // A~C not approved: C stays out
      { a: "D", b: "E", score: 4 },
      { a: "E", b: "F", score: 4 },
      { a: "D", b: "F", score: 5 },
    ]);
    expect(groups.map((group) => [...group].sort())).toEqual(
      expect.arrayContaining([
        ["A", "B"],
        ["D", "E", "F"],
      ]),
    );
    expect(groups).toHaveLength(2);
  });
});
