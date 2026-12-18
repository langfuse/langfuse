import { expect, it } from "vitest";
import { facetUpdateAppliedProperties } from "./topicsAnalytics";

it("keeps a requested backfill distinct from a forward-only result without sending facet IDs", () => {
  const input = { mode: "backfill", facetIds: ["private-id"] } as const;
  expect(facetUpdateAppliedProperties(input, { backfill: false }, 1)).toEqual({
    targetVersion: 2,
    facetCount: 1,
    requestedMode: "backfill",
    mode: "going_forward",
  });
});
