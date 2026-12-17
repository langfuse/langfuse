// @vitest-environment node

import { describe, expect, it } from "vitest";

import { getAvailableCloudRegionOptions } from "@/src/features/organizations/cloudRegions";

const regionNames = (currentRegion?: string) =>
  getAvailableCloudRegionOptions(currentRegion).map((region) => region.name);

describe("getAvailableCloudRegionOptions", () => {
  it("offers only IN on IN", () => {
    expect(regionNames("IN")).toEqual(["IN"]);
  });

  it.each(["US", "EU", "JP", "HIPAA", undefined])(
    "keeps IN out of the picker on %s",
    (currentRegion) => {
      expect(regionNames(currentRegion)).not.toContain("IN");
    },
  );
});
