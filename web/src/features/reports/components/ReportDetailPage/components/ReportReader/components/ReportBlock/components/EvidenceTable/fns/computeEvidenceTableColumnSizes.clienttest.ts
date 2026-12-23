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
    expect(toolWidth!.size).toBeLessThan(fixWidth!.size);
    const totalWidth = sizes.reduce((sum, col) => sum + col.size, 0);
    expect(totalWidth).toBeLessThanOrEqual(720);
  });

  it("keeps total width within budget when compact columns sit beside prose columns", () => {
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
    expect(sizes[0]!.size).toBeGreaterThanOrEqual(80);
    expect(sizes[3]!.size).toBeGreaterThan(sizes[0]!.size);
    expect(sizes[4]!.size).toBeGreaterThan(sizes[0]!.size);
  });

  it("falls back to minimum column width when columns exceed the table budget", () => {
    const columns = Array.from({ length: 10 }, (_, i) => `Col ${i + 1}`);
    const sizes = computeEvidenceTableColumnSizes(columns, []);

    expect(sizes).toHaveLength(10);
    expect(sizes.every((col) => col.size === 80 && col.minSize === 80)).toBe(
      true,
    );
  });
});
