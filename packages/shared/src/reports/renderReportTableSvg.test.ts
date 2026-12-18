import { describe, expect, it } from "vitest";
import { renderReportTableSvg } from "./renderReportTableSvg";

describe("renderReportTableSvg", () => {
  it("renders columns, rows, and XML-escaped cell values", () => {
    const svg = renderReportTableSvg({
      title: "Latency & Errors",
      subtitle: "Last 24h",
      columns: ["Model", "Errors", "P95 <ms>"],
      rows: [
        ["gpt-4o", 12, "850"],
        ["claude-3.5", 3, "620"],
      ],
    });

    expect(svg).not.toBeNull();
    expect(svg).toContain("<svg");
    expect(svg).toContain("Latency &amp; Errors");
    expect(svg).toContain("P95 &lt;ms&gt;");
    expect(svg).toContain("gpt-4o");
    expect(svg).toContain("claude-3.5");
  });

  it("caps rows and annotates hidden row count", () => {
    const rows = Array.from({ length: 20 }, (_, i) => [`row-${i}`, i]);
    const svg = renderReportTableSvg({
      title: "Large table",
      columns: ["Name", "Count"],
      rows,
    });

    expect(svg).not.toBeNull();
    expect(svg).toContain("row-0");
    expect(svg).toContain("row-14");
    expect(svg).not.toContain("row-15");
    expect(svg).toContain("+5 more rows");
  });

  it("returns null when there are no columns", () => {
    expect(
      renderReportTableSvg({
        title: "Empty",
        columns: [],
        rows: [],
      }),
    ).toBeNull();
  });
});
