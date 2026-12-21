import { describe, expect, it } from "vitest";
import { computeEvidenceTableColumnSizes } from "./computeEvidenceTableColumnSizes";

describe("computeEvidenceTableColumnSizes", () => {
  it("gives prose columns wider initial widths than compact metric columns while fitting the reading width", () => {
    const sizes = computeEvidenceTableColumnSizes(
      ["Tool", "Error rate", "Main cause", "Fix"],
      [
        {
          cells: [
            "listObservations",
            "8.3% (255)",
            "Name-like columns need 'any of' instead of '=' in advanced filters",
            "Accept '=' and coerce automatically on the server before querying",
          ],
        },
        {
          cells: [
            "queryMetrics",
            "4.5% (98)",
            "High-cardinality dimensions need an explicit row limit",
            "Auto-fill default row limits and add examples to the schema",
          ],
        },
      ],
    );

    const [toolWidth, errorRateWidth, causeWidth, fixWidth] = sizes;
    expect(errorRateWidth!.size).toBeLessThan(toolWidth!.size);
    expect(toolWidth!.size).toBeLessThan(causeWidth!.size);
    expect(causeWidth!.size).toBe(fixWidth!.size);
    const totalWidth = sizes.reduce((sum, col) => sum + col.size, 0);
    expect(totalWidth).toBeLessThanOrEqual(720);
  });

  it("keeps total width within budget when compact minimum-width columns sit beside prose columns", () => {
    const sizes = computeEvidenceTableColumnSizes(
      ["#", "P", "Count", "Main cause", "Fix"],
      [
        {
          cells: [
            1,
            "P1",
            42,
            "Name-like columns need 'any of' instead of '=' in advanced filters",
            "Accept '=' and coerce automatically on the server before querying",
          ],
        },
      ],
    );

    const totalWidth = sizes.reduce((sum, col) => sum + col.size, 0);
    expect(totalWidth).toBeLessThanOrEqual(720);
    expect(sizes[0]!.size).toBe(80);
    expect(sizes[3]!.size).toBeGreaterThan(sizes[0]!.size);
    expect(sizes[4]!.size).toBe(sizes[3]!.size);
  });

  it("clamps widths between min and max bounds including empty tables", () => {
    const sizes = computeEvidenceTableColumnSizes(
      ["#", "A very long column header that describes an observation metric"],
      [],
    );

    expect(sizes[0]).toEqual({ size: 80, minSize: 80 });
    expect(sizes[1]).toEqual({ size: 360, minSize: 80 });
  });
});
