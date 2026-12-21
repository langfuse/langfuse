import { describe, expect, it } from "vitest";
import { type ReportBlock } from "@/src/features/reports/schema";
import { validateTableColumnLengths } from "@/src/features/reports/server/fns/validateTableColumnLengths";

describe("validateTableColumnLengths", () => {
  it("returns no warnings for compact tables, single-long-identifier tables, and live query tables", () => {
    const blocks: ReportBlock[] = [
      {
        id: "compact-table",
        schema: "table@1",
        props: {
          columns: ["Tool", "Error rate", "Count"],
          rows: [
            { id: "r1", cells: ["listObservations", "8.3%", 255] },
            { id: "r2", cells: ["queryMetrics", "4.5%", 98] },
          ],
        },
      },
      {
        id: "single-id-table",
        schema: "table@1",
        props: {
          columns: ["Trace ID", "Latency (ms)", "Status"],
          rows: [
            {
              id: "r1",
              cells: [
                "trace-checkout-workflow-prod-eu-west-1-9f8e7d6c5b4a3210-attempt-1",
                1420,
                "ERROR",
              ],
            },
          ],
        },
      },
      {
        id: "live-table",
        schema: "table@1",
        props: {
          source: {
            kind: "query",
            query: {
              schema: "observations@1",
              lookbackHours: 24,
              limit: 20,
            },
          },
          columns: [
            { field: "id", label: "ID" },
            { field: "name", label: "Name" },
          ],
        },
      },
    ];

    expect(
      validateTableColumnLengths({ documentId: "overview", blocks }),
    ).toEqual([]);
  });

  it("warns when any string cell exceeds the cell length limit or contains newlines", () => {
    const longCell = "a".repeat(125);
    const blocks: ReportBlock[] = [
      {
        id: "long-cell-table",
        schema: "table@1",
        props: {
          columns: ["Tool", "Notes"],
          rows: [{ id: "r1", cells: ["queryMetrics", longCell] }],
        },
      },
      {
        id: "multiline-table",
        schema: "table@1",
        props: {
          columns: ["Tool", "Steps"],
          rows: [{ id: "r1", cells: ["queryMetrics", "Step 1\nStep 2"] }],
        },
      },
    ];

    const warnings = validateTableColumnLengths({
      documentId: "reliability",
      blocks,
    });

    expect(warnings).toHaveLength(2);
    expect(warnings[0]).toContain("reliability");
    expect(warnings[0]).toContain("long-cell-table");
    expect(warnings[0]).toContain("'Notes'");
    expect(warnings[0]).toContain("125");
    expect(warnings[1]).toContain("multiline-table");
    expect(warnings[1]).toContain("'Steps'");
    expect(warnings[1]).toContain("newlines");
  });

  it("warns when a nested table has two or more wide text columns", () => {
    const wideA = "x".repeat(70);
    const wideB = "y".repeat(75);
    const blocks: ReportBlock[] = [
      {
        id: "side-by-side",
        schema: "row@1",
        props: {
          children: [
            {
              id: "errors-table",
              schema: "table@1",
              props: {
                columns: ["Tool", "Error rate", "Main cause", "Fix"],
                rows: [
                  {
                    id: "r1",
                    cells: ["listObservations", "8.3%", wideA, wideB],
                  },
                ],
              },
            },
          ],
        },
      },
    ];

    const warnings = validateTableColumnLengths({
      documentId: "tool-reliability",
      blocks,
    });

    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("tool-reliability");
    expect(warnings[0]).toContain("errors-table");
    expect(warnings[0]).toContain("'Main cause'");
    expect(warnings[0]).toContain("'Fix'");
  });

  it("warns when a 4+ column table exceeds total max row width even with moderate cells", () => {
    const fiftyEightChars = "z".repeat(58);
    const blocks: ReportBlock[] = [
      {
        id: "dense-table",
        schema: "table@1",
        props: {
          columns: ["Col A", "Col B", "Col C", "Col D"],
          rows: [
            {
              id: "r1",
              cells: [
                fiftyEightChars,
                fiftyEightChars,
                fiftyEightChars,
                fiftyEightChars,
              ],
            },
          ],
        },
      },
    ];

    const warnings = validateTableColumnLengths({
      documentId: "dense-doc",
      blocks,
    });

    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("dense-doc");
    expect(warnings[0]).toContain("dense-table");
    expect(warnings[0]).toContain("232 chars");
  });
});
