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

  it("warns when a table has more than 5 columns even with short cells", () => {
    const blocks: ReportBlock[] = [
      {
        id: "wide-col-count-table",
        schema: "table@1",
        props: {
          columns: ["Tool", "Calls", "Errors", "Rate", "p50", "p95"],
          rows: [
            {
              id: "r1",
              cells: ["queryMetrics", 2180, 98, "4.5%", "120ms", "480ms"],
            },
          ],
        },
      },
    ];

    const warnings = validateTableColumnLengths({
      documentId: "metrics",
      blocks,
    });

    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("metrics");
    expect(warnings[0]).toContain("wide-col-count-table");
    expect(warnings[0]).toContain("6 columns");
    expect(warnings[0]).toContain("~840px");
    expect(warnings[0]).toContain("Drop less relevant");
  });

  it("warns when estimated table width exceeds the reading column budget", () => {
    const thirtyChars = "m".repeat(30);
    const blocks: ReportBlock[] = [
      {
        id: "crowded-5col-table",
        schema: "table@1",
        props: {
          columns: ["Service", "Endpoint", "Model", "Region", "Owner"],
          rows: [
            {
              id: "r1",
              cells: [
                thirtyChars,
                thirtyChars,
                thirtyChars,
                thirtyChars,
                thirtyChars,
              ],
            },
          ],
        },
      },
    ];

    const warnings = validateTableColumnLengths({
      documentId: "overview",
      blocks,
    });

    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("crowded-5col-table");
    expect(warnings[0]).toContain("5 columns");
    expect(warnings[0]).toContain("~840px");
  });

  it("warns when a table nested inside row@1 exceeds the narrower side-by-side slot budget", () => {
    const blocks: ReportBlock[] = [
      {
        id: "two-up-row",
        schema: "row@1",
        props: {
          children: [
            {
              id: "nested-compact-table",
              schema: "table@1",
              props: {
                columns: ["Tool", "Calls", "Errors", "Rate"],
                rows: [{ id: "r1", cells: ["queryMetrics", 2180, 98, "4.5%"] }],
              },
            },
          ],
        },
      },
    ];

    const warnings = validateTableColumnLengths({
      documentId: "summary",
      blocks,
    });

    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("nested-compact-table");
    expect(warnings[0]).toContain("~415px");
    expect(warnings[0]).toContain("<= 3 columns");
  });
});
