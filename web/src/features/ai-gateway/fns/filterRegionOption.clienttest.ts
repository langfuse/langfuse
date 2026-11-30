import { describe, expect, it } from "vitest";

import { bedrockRegionGroups } from "@/src/features/ai-gateway/constants/bedrockRegions";
import { vertexLocationGroups } from "@/src/features/ai-gateway/constants/vertexLocations";
import type { RegionGroup } from "@/src/features/ai-gateway/types/regionGroup";

import { filterRegionOption } from "./filterRegionOption";

function matchingRegionValues(groups: RegionGroup[], search: string) {
  return groups
    .flatMap((group) => group.regions)
    .filter(
      (region) => filterRegionOption(region.value, search, [region.label]) > 0,
    )
    .map((region) => region.value);
}

describe("filterRegionOption", () => {
  it("matches region codes and labels by word or code segment without cross-field fuzzy matches", () => {
    expect(matchingRegionValues(bedrockRegionGroups, "eu-west")).toEqual([
      "eu-west-1",
      "eu-west-2",
      "eu-west-3",
    ]);

    expect(matchingRegionValues(bedrockRegionGroups, "us west")).toEqual([
      "us-west-1",
      "us-west-2",
      "us-gov-west-1",
    ]);

    expect(matchingRegionValues(bedrockRegionGroups, "europe west")).toEqual([
      "eu-west-1",
      "eu-west-2",
      "eu-west-3",
    ]);

    expect(matchingRegionValues(bedrockRegionGroups, "frankfurt")).toEqual([
      "eu-central-1",
    ]);

    expect(matchingRegionValues(bedrockRegionGroups, "sao paulo")).toEqual([
      "sa-east-1",
    ]);

    expect(matchingRegionValues(bedrockRegionGroups, "il")).toEqual([
      "il-central-1",
    ]);

    expect(matchingRegionValues(vertexLocationGroups, "us east")).toEqual([
      "us-east1",
      "us-east4",
      "us-east5",
    ]);

    expect(matchingRegionValues(vertexLocationGroups, "zurich")).toEqual([
      "europe-west6",
    ]);

    expect(matchingRegionValues(bedrockRegionGroups, "   ")).toHaveLength(
      bedrockRegionGroups.flatMap((group) => group.regions).length,
    );
  });
});
