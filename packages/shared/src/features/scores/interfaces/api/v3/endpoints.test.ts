import { describe, expect, it } from "vitest";
import { GetScoresQueryV3 } from "./endpoints";

describe("GET /api/public/v3/scores numeric bounds", () => {
  it.each([
    ["valueMin", ""],
    ["valueMin", "%20"],
    ["valueMax", "%09%20"],
  ] as const)("treats a blank %s (%s) as omitted", (bound, encodedValue) => {
    const query = Object.fromEntries(
      new URLSearchParams(`dataType=NUMERIC&${bound}=${encodedValue}`),
    );

    expect(GetScoresQueryV3.parse(query)[bound]).toBeUndefined();
  });

  it("preserves zero, negative and non-finite bound validation", () => {
    expect(
      GetScoresQueryV3.parse({
        dataType: "NUMERIC",
        valueMin: " -1.5 ",
        valueMax: "0",
      }),
    ).toMatchObject({ valueMin: -1.5, valueMax: 0 });

    expect(
      GetScoresQueryV3.safeParse({
        dataType: "NUMERIC",
        valueMin: "Infinity",
      }).success,
    ).toBe(false);
  });
});
