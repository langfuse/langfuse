import { describe, expect, it } from "vitest";

import { filterCommandOption } from "./filterCommandOption";

const sampleRegions = [
  { value: "us-east-1", label: "US East (N. Virginia)" },
  { value: "us-west-1", label: "US West (N. California)" },
  { value: "us-west-2", label: "US West (Oregon)" },
  { value: "us-gov-west-1", label: "AWS GovCloud (US-West)" },
  { value: "sa-east-1", label: "South America (São Paulo)" },
  { value: "eu-central-1", label: "Europe (Frankfurt)" },
  { value: "eu-west-1", label: "Europe (Ireland)" },
  { value: "eu-west-2", label: "Europe (London)" },
  { value: "eu-west-3", label: "Europe (Paris)" },
  { value: "eu-south-1", label: "Europe (Milan)" },
  { value: "il-central-1", label: "Israel (Tel Aviv)" },
  { value: "us-east1", label: "South Carolina" },
  { value: "europe-west6", label: "Zürich" },
];

function rankedRegions(search: string) {
  return sampleRegions
    .map((region) => ({
      value: region.value,
      score: filterCommandOption(region.value, search, [region.label]),
    }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .map(({ value }) => value);
}

describe("filterCommandOption", () => {
  it("ranks exact > starts-with > word start > contains > acronym and hides scattered fuzzy matches", () => {
    const exact = filterCommandOption("west", "west");
    const startsWith = filterCommandOption("west-coast", "west");
    const wordStart = filterCommandOption("eu-west-1", "west");
    const contains = filterCommandOption("midwest", "west");
    const acronym = filterCommandOption("World Energy Storage Tech", "west");
    const scatteredFuzzy = filterCommandOption("us-east-1", "west");

    expect(exact).toBeGreaterThan(startsWith);
    expect(startsWith).toBeGreaterThan(wordStart);
    expect(wordStart).toBeGreaterThan(contains);
    expect(contains).toBeGreaterThan(acronym);
    expect(acronym).toBeGreaterThan(0);
    expect(scatteredFuzzy).toBe(0);
  });

  it("returns full score for empty or whitespace-only queries and 0 for empty candidates", () => {
    expect(filterCommandOption("eu-west-1", "")).toBe(1);
    expect(filterCommandOption("eu-west-1", "   ")).toBe(1);
    expect(filterCommandOption("", "eu")).toBe(0);
    expect(filterCommandOption("", "eu", ["   "])).toBe(0);
  });

  it("matches against keywords as well as values and keeps the strongest match", () => {
    expect(
      filterCommandOption("opt_123", "production", ["Production"]),
    ).toBeGreaterThan(
      filterCommandOption("opt_456", "production", ["Pre-production"]),
    );

    expect(
      filterCommandOption("opt_123", "current", ["Regression", "(current)"]),
    ).toBeGreaterThan(0);

    expect(filterCommandOption("", "none", ["None"])).toBeGreaterThan(0);
  });

  it("handles word starts across dashes, dots, slashes, underscores, and later occurrences", () => {
    const dashWordStart = filterCommandOption("gpt-4.1-mini", "4.1");
    const dotWordStart = filterCommandOption("gpt-4.1-mini", "1-mini");
    const slashWordStart = filterCommandOption(
      "anthropic/claude-sonnet-4",
      "claude",
    );
    const underscoreWordStart = filterCommandOption("get_weather_tool", "tool");
    const laterWordStart = filterCommandOption("admin input", "in");
    const midWordContains = filterCommandOption("admin", "in");

    expect(dashWordStart).toBe(dotWordStart);
    expect(slashWordStart).toBe(underscoreWordStart);
    expect(laterWordStart).toBeGreaterThan(midWordContains);
  });

  it("matches intentional word-initial acronyms while rejecting scattered letters and typos", () => {
    expect(
      filterCommandOption("Human Annotation Queue", "haq"),
    ).toBeGreaterThan(0);
    expect(
      filterCommandOption("anthropic claude-sonnet-4", "cs4"),
    ).toBeGreaterThan(0);
    expect(filterCommandOption("claude-sonnet-4", "cls")).toBe(0);
    expect(filterCommandOption("claude-sonnet-4", "claudx")).toBe(0);
    expect(filterCommandOption("production", "pdn")).toBe(0);
  });

  it("supports case- and diacritic-insensitive multi-word queries across value and keywords", () => {
    const contiguous = filterCommandOption("us-west-1", "us west", [
      "US West (N. California)",
    ]);
    const splitAcrossSeparators = filterCommandOption(
      "us-gov-west-1",
      "us west",
      ["AWS GovCloud (US-West)"],
    );
    const crossField = filterCommandOption("eu-west-1", "europe west", [
      "Europe (Ireland)",
    ]);

    expect(contiguous).toBeGreaterThan(splitAcrossSeparators);
    expect(splitAcrossSeparators).toBeGreaterThan(0);
    expect(crossField).toBeGreaterThan(0);
    expect(
      filterCommandOption("eu-west-1", "europe east", ["Europe (Ireland)"]),
    ).toBe(0);
    expect(
      filterCommandOption("sa-east-1", "sao paulo", [
        "South America (São Paulo)",
      ]),
    ).toBeGreaterThan(0);
    expect(filterCommandOption("europe-west6", "zurich", ["Zürich"])).toBe(1);
  });

  it("filters region options without cross-field scattered matches", () => {
    expect(rankedRegions("eu-west")).toEqual([
      "eu-west-1",
      "eu-west-2",
      "eu-west-3",
    ]);

    expect(rankedRegions("us west")).toEqual([
      "us-west-1",
      "us-west-2",
      "us-gov-west-1",
    ]);

    expect(rankedRegions("europe west")).toEqual([
      "eu-west-1",
      "eu-west-2",
      "eu-west-3",
      "europe-west6",
    ]);

    expect(rankedRegions("frankfurt")).toEqual(["eu-central-1"]);
    expect(rankedRegions("sao paulo")).toEqual(["sa-east-1"]);
    expect(rankedRegions("zurich")).toEqual(["europe-west6"]);
    expect(rankedRegions("us east")).toEqual(["us-east-1", "us-east1"]);
    expect(rankedRegions("il")[0]).toBe("il-central-1");
  });
});
