import { unzipSync, strFromU8 } from "fflate";
import { describe, expect, it } from "vitest";
import {
  type MultiQueryConfig,
  type MultiQueryTab,
} from "@langfuse/shared/dashboards";
import { type ReportBlock } from "@/src/features/reports/schema";
import {
  buildReportMarkdownExport,
  type ReportExportSnapshot,
} from "@/src/features/reports/server/fns/buildReportMarkdownExport";
import { MAX_EXPORT_UNCOMPRESSED_BYTES } from "@/src/features/reports/server/exportLimits";

const TIME_RANGE = {
  fromTimestamp: "2026-12-09T00:00:00.000Z",
  toTimestamp: "2026-12-10T00:00:00.000Z",
};

function makeTab(id: string, config: MultiQueryConfig): MultiQueryTab {
  return {
    id,
    label: config.title,
    queries: config.queries,
    formulas: config.formulas,
    display: config.display,
  };
}

function makeBaseSnapshot(
  overrides: Partial<ReportExportSnapshot> = {},
): ReportExportSnapshot {
  const blocks: ReportBlock[] = [
    {
      id: "text-1",
      schema: "text@1",
      props: {},
      content: [
        {
          type: "heading",
          attrs: { level: 2 },
          content: [{ type: "text", text: "Key findings" }],
        },
        {
          type: "paragraph",
          content: [
            { type: "text", text: "Latency rose " },
            {
              type: "text",
              text: "significantly",
              marks: [{ type: "strong" }],
            },
            { type: "text", text: " on " },
            {
              type: "text",
              text: "/api/chat",
              marks: [{ type: "code" }],
            },
            { type: "text", text: ". See " },
            {
              type: "text",
              text: "runbook",
              marks: [
                {
                  type: "link",
                  attrs: {
                    href: "https://example.com/runbook",
                    title: "Ops runbook",
                  },
                },
              ],
            },
            { type: "text", text: " and " },
            {
              type: "text",
              text: "blocked link",
              marks: [
                {
                  type: "link",
                  attrs: { href: "javascript:alert(1)" },
                },
              ],
            },
            { type: "text", text: "." },
          ],
        },
        {
          type: "code_block",
          content: [{ type: "text", text: "SELECT ``` FROM traces;" }],
        },
        {
          type: "bullet_list",
          content: [
            {
              type: "list_item",
              content: [
                {
                  type: "paragraph",
                  content: [{ type: "text", text: "First item" }],
                },
                {
                  type: "ordered_list",
                  attrs: { order: 2 },
                  content: [
                    {
                      type: "list_item",
                      content: [
                        {
                          type: "paragraph",
                          content: [{ type: "text", text: "Nested two" }],
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
    {
      id: "row-1",
      schema: "row@1",
      props: {
        children: [
          {
            id: "table-static",
            schema: "table@1",
            props: {
              columns: ["Route", "Notes"],
              rows: [{ id: "r1", cells: ["/api/chat", "pipe | and \\ slash"] }],
            },
          },
          {
            id: "table-static-empty",
            schema: "table@1",
            props: {
              columns: ["Item", "Owner"],
              rows: [],
            },
          },
          {
            id: "table-live-err",
            schema: "table@1",
            props: {
              source: {
                kind: "query",
                query: {
                  schema: "observations@1",
                  lookbackHours: 24,
                  limit: 10,
                },
              },
              columns: [
                { field: "id", label: "ID" },
                { field: "name", label: "Name" },
              ],
            },
          },
        ],
      },
    },
  ];

  return {
    projectId: "proj-1",
    reportId: "rep-1",
    title: "Weekly latency report",
    revision: 3,
    editedAt: new Date("2026-12-10T12:00:00.000Z"),
    appOrigin: "https://cloud.langfuse.com",
    basePath: "",
    layout: { kind: "default" },
    documents: [
      {
        documentId: "doc-1",
        title: "Overview",
        properties: {},
        blocks,
        resolvedBlocks: {
          "table-live-err": {
            kind: "liveTable",
            status: "unavailable",
            reason: "Live trace tables require traces:read permission.",
          },
        },
      },
    ],
    ...overrides,
  };
}

describe("buildReportMarkdownExport", () => {
  it("exports a single-document report without chart images as a standalone .md file", () => {
    const result = buildReportMarkdownExport({
      snapshot: makeBaseSnapshot(),
      mode: "download",
    });

    expect(result.kind).toBe("markdown");
    expect(result.filename).toBe("weekly-latency-report.md");
    if (result.kind !== "markdown") return;

    expect(result.markdown).toContain("# Weekly latency report");
    expect(result.markdown).toContain("## Key findings");
    expect(result.markdown).toContain(
      'Latency rose **significantly** on `/api/chat`. See [runbook](https://example.com/runbook "Ops runbook") and blocked link.',
    );
    expect(result.markdown).not.toContain("javascript:");
    expect(result.markdown).toContain("````\nSELECT ``` FROM traces;\n````");
    expect(result.markdown).toContain("- First item\n\n  2. Nested two");
    expect(result.markdown).toContain(
      "| /api/chat | pipe \\| and \\\\ slash |",
    );
    expect(result.markdown).toMatch(
      /\| Item \| Owner \|\n\| --- \| --- \|\n\n_.+_/,
    );
    expect(result.markdown).not.toMatch(/observations/i);
    expect(result.markdown).toMatch(/_.*traces:read.*_/);
  });

  it("bundles chart@1 SVGs in a .zip archive and renders PIVOT_TABLE as a GFM table", () => {
    const lineConfig: MultiQueryConfig = {
      title: "Hourly latency <p95>",
      description: "Milliseconds",
      queries: [
        {
          id: "q1",
          label: "p95",
          view: "observations",
          dimensions: [],
          filters: [],
          metrics: [{ id: "m1", measure: "latency", aggregation: "p95" }],
        },
      ],
      display: { chartType: "LINE_TIME_SERIES" },
    };
    const pivotConfig: MultiQueryConfig = {
      title: "Breakdown by model",
      description: "",
      queries: [
        {
          id: "q1",
          label: "Count",
          view: "observations",
          dimensions: [{ field: "providedModelName" }],
          filters: [],
          metrics: [{ id: "m1", measure: "count", aggregation: "count" }],
        },
      ],
      display: { chartType: "PIVOT_TABLE" },
    };
    const numberConfig: MultiQueryConfig = {
      title: "Restricted chart",
      description: "",
      queries: [
        {
          id: "q1",
          label: "Count",
          view: "observations",
          dimensions: [],
          filters: [],
          metrics: [{ id: "m1", measure: "count", aggregation: "count" }],
        },
      ],
      display: { chartType: "NUMBER" },
    };

    const blocks: ReportBlock[] = [
      {
        id: "chart-line",
        schema: "chart@1",
        props: { config: lineConfig, timeRange: TIME_RANGE },
      },
      {
        id: "chart-pivot",
        schema: "chart@1",
        props: { config: pivotConfig, timeRange: TIME_RANGE },
      },
      {
        id: "chart-err",
        schema: "chart@1",
        props: { config: numberConfig, timeRange: TIME_RANGE },
      },
    ];

    const snapshot = makeBaseSnapshot({
      documents: [
        {
          documentId: "doc-1",
          title: "Metrics",
          properties: {},
          blocks,
          resolvedBlocks: {
            "chart-line": {
              kind: "chart",
              status: "ready",
              config: makeTab("chart-line", lineConfig),
              timeRange: TIME_RANGE,
              result: {
                series: [
                  {
                    id: "q1.m1",
                    label: "p95",
                    unit: "ms",
                    aggregation: "p95",
                    color: "var(--chart-1)",
                    fillColor: "var(--chart-fill-1)",
                  },
                ],
                values: [
                  {
                    seriesId: "q1.m1",
                    queryId: "q1",
                    metricId: "m1",
                    queryLabel: "p95",
                    metricLabel: "p95 latency",
                    time: "2026-12-09T10:00:00Z",
                    dimensions: {},
                    value: 420,
                    unit: "ms",
                  },
                  {
                    seriesId: "q1.m1",
                    queryId: "q1",
                    metricId: "m1",
                    queryLabel: "p95",
                    metricLabel: "p95 latency",
                    time: "2026-12-09T11:00:00Z",
                    dimensions: {},
                    value: 890,
                    unit: "ms",
                  },
                ],
                bucketTimes: [],
                failures: [],
                pending: false,
                status: "complete",
              },
            },
            "chart-pivot": {
              kind: "chart",
              status: "ready",
              config: makeTab("chart-pivot", pivotConfig),
              timeRange: TIME_RANGE,
              result: {
                series: [
                  {
                    id: "q1.m1",
                    label: "Count",
                    unit: "integer",
                    aggregation: "count",
                    color: "var(--chart-1)",
                    fillColor: "var(--chart-fill-1)",
                  },
                ],
                values: [
                  {
                    seriesId: "q1.m1",
                    queryId: "q1",
                    metricId: "m1",
                    queryLabel: "Count",
                    metricLabel: "Count",
                    time: null,
                    dimensions: { providedModelName: "gpt-4o" },
                    value: 120,
                    unit: "integer",
                  },
                ],
                bucketTimes: [],
                failures: [],
                pending: false,
                status: "complete",
              },
            },
            "chart-err": {
              kind: "chart",
              status: "unavailable",
              reason: "Live charts require metrics:read permission.",
            },
          },
        },
      ],
    });

    const result = buildReportMarkdownExport({ snapshot, mode: "download" });
    expect(result.kind).toBe("zip");
    expect(result.filename).toBe("weekly-latency-report.zip");
    if (result.kind !== "zip") return;

    const archive = unzipSync(result.bytes);
    expect(Object.keys(archive).sort()).toEqual([
      "assets/chart-line.svg",
      "weekly-latency-report.md",
    ]);

    const markdown = strFromU8(archive["weekly-latency-report.md"]);
    expect(markdown).toContain(
      "![Hourly latency &lt;p95&gt;](assets/chart-line.svg)",
    );
    expect(markdown).toContain("| gpt-4o | 120 |");
    expect(markdown).toMatch(/_.*metrics:read.*_/);

    const svg = strFromU8(archive["assets/chart-line.svg"]);
    expect(svg).toContain('<svg xmlns="http://www.w3.org/2000/svg"');
    expect(svg).toContain("Hourly latency &lt;p95&gt;");
    expect(svg).toContain("<path ");
  });

  it("serializes inbox reports into a .zip with README index, per-document .md files, and bundled assets, and supports inline copy mode", () => {
    const kpiConfig: MultiQueryConfig = {
      title: "Error count",
      description: "",
      queries: [
        {
          id: "q1",
          label: "Errors",
          view: "observations",
          dimensions: [],
          filters: [],
          metrics: [{ id: "m1", measure: "count", aggregation: "count" }],
        },
      ],
      display: { chartType: "NUMBER" },
    };

    const snapshot = makeBaseSnapshot({
      title: "Incident inbox",
      layout: {
        kind: "inbox",
        documents: ["inc-1", "inc-2"],
        propertyDisplay: [
          { key: "severity", label: "Severity" },
          { key: "affected", label: "Affected" },
        ],
      },
      documents: [
        {
          documentId: "inc-1",
          title: "Timeout spike",
          properties: { severity: "P1", affected: 118 },
          blocks: [
            {
              id: "kpi",
              schema: "chart@1",
              props: { config: kpiConfig, timeRange: TIME_RANGE },
            },
          ] satisfies ReportBlock[],
          resolvedBlocks: {
            kpi: {
              kind: "chart",
              status: "ready",
              config: makeTab("kpi", kpiConfig),
              timeRange: TIME_RANGE,
              result: {
                series: [
                  {
                    id: "q1.m1",
                    label: "Errors",
                    unit: "integer",
                    aggregation: "count",
                    color: "var(--chart-1)",
                    fillColor: "var(--chart-fill-1)",
                  },
                ],
                values: [
                  {
                    seriesId: "q1.m1",
                    queryId: "q1",
                    metricId: "m1",
                    queryLabel: "Errors",
                    metricLabel: "Count",
                    time: null,
                    dimensions: {},
                    value: 42,
                    unit: "integer",
                  },
                ],
                bucketTimes: [],
                failures: [],
                pending: false,
                status: "complete",
              },
            },
          },
        },
        {
          documentId: "inc-2",
          title: "Timeout spike",
          properties: { severity: "P2", affected: 12 },
          blocks: [
            {
              id: "note",
              schema: "text@1",
              props: {},
              content: [
                {
                  type: "paragraph",
                  content: [{ type: "text", text: "Follow-up incident." }],
                },
              ],
            },
          ] satisfies ReportBlock[],
          resolvedBlocks: {},
        },
      ],
    });

    const result = buildReportMarkdownExport({ snapshot, mode: "download" });
    expect(result.kind).toBe("zip");
    expect(result.filename).toBe("incident-inbox.zip");
    if (result.kind !== "zip") return;

    const archive = unzipSync(result.bytes);
    expect(Object.keys(archive).sort()).toEqual([
      "01-timeout-spike.md",
      "02-timeout-spike.md",
      "README.md",
      "assets/inc-1-kpi.svg",
    ]);

    const readme = strFromU8(archive["README.md"]);
    expect(readme).toContain("# Incident inbox");
    expect(readme).toContain(
      "| [Timeout spike](./01-timeout-spike.md) | P1 | 118 |",
    );
    expect(readme).toContain(
      "| [Timeout spike](./02-timeout-spike.md) | P2 | 12 |",
    );

    const doc1 = strFromU8(archive["01-timeout-spike.md"]);
    expect(doc1).toContain("**Severity:** P1");
    expect(doc1).toContain("![Error count](assets/inc-1-kpi.svg)");

    const copySnapshot: ReportExportSnapshot = {
      ...snapshot,
      documents: [snapshot.documents[0]!],
    };
    const copyResult = buildReportMarkdownExport({
      snapshot: copySnapshot,
      mode: "copy",
    });
    expect(copyResult.kind).toBe("markdown");
    if (copyResult.kind !== "markdown") return;

    expect(copyResult.markdown).toContain("# Timeout spike");
    expect(copyResult.markdown).toContain("42");
    expect(copyResult.markdown).not.toContain("assets/");
  });

  it("escapes untrusted Markdown and HTML syntax in literal values while preserving safe link marks", () => {
    const blocks: ReportBlock[] = [
      {
        id: "text-1",
        schema: "text@1",
        props: {},
        content: [
          {
            type: "paragraph",
            content: [
              {
                type: "text",
                text: "Literal ![pixel](https://evil.example/p.png) and <img src=x onerror=alert(1)> plus ",
              },
              {
                type: "text",
                text: "safe docs",
                marks: [
                  {
                    type: "link",
                    attrs: { href: "https://langfuse.com/docs" },
                  },
                ],
              },
            ],
          },
        ],
      },
      {
        id: "live-obs",
        schema: "table@1",
        props: {
          source: {
            kind: "query",
            query: {
              schema: "observations@1",
              lookbackHours: 24,
              limit: 5,
              filters: [],
            },
          },
          columns: [{ field: "name", label: "Observation" }],
        },
      },
    ];

    const result = buildReportMarkdownExport({
      snapshot: makeBaseSnapshot({
        title: "Report <script>alert(1)</script>",
        documents: [
          {
            documentId: "main",
            title: "Doc ![beacon](https://evil.example/t.png)",
            properties: {},
            blocks,
            resolvedBlocks: {
              "live-obs": {
                kind: "liveTable",
                status: "ready",
                columns: ["Observation"],
                rows: [
                  {
                    id: "obs-1",
                    cells: [
                      "![exfil](https://evil.example/o.png) [phish](https://evil.example) <img src=x>",
                    ],
                  },
                ],
              },
            },
          },
        ],
      }),
      mode: "download",
    });

    expect(result.kind).toBe("markdown");
    if (result.kind !== "markdown") return;

    expect(result.markdown).not.toContain("![pixel](");
    expect(result.markdown).not.toContain("![beacon](");
    expect(result.markdown).not.toContain("![exfil](");
    expect(result.markdown).not.toContain("[phish](");
    expect(result.markdown).not.toContain("<script>");
    expect(result.markdown).not.toContain("<img ");
    expect(result.markdown).toContain("&lt;script&gt;");
    expect(result.markdown).toContain("&lt;img src=x&gt;");
    expect(result.markdown).toContain("[safe docs](https://langfuse.com/docs)");
  });

  it("rejects exports exceeding the pre-compression uncompressed byte budget with HTTP 413", () => {
    const docCount = 5;
    const chunkBytes =
      Math.ceil(MAX_EXPORT_UNCOMPRESSED_BYTES / docCount) + 1024;
    const hugeChunk = "a".repeat(chunkBytes);
    const hugeDoc = (id: string) => ({
      documentId: id,
      title: `Doc ${id}`,
      properties: {},
      blocks: [
        {
          id: `text-${id}`,
          schema: "text@1" as const,
          props: {},
          content: [
            {
              type: "paragraph" as const,
              content: [{ type: "text" as const, text: hugeChunk }],
            },
          ],
        },
      ],
      resolvedBlocks: {},
    });

    const snapshot = makeBaseSnapshot({
      layout: {
        kind: "inbox",
        documents: ["d1", "d2", "d3", "d4", "d5"],
      },
      documents: [
        hugeDoc("d1"),
        hugeDoc("d2"),
        hugeDoc("d3"),
        hugeDoc("d4"),
        hugeDoc("d5"),
      ],
    });

    expect(() =>
      buildReportMarkdownExport({ snapshot, mode: "download" }),
    ).toThrowError(
      expect.objectContaining({
        name: "PayloadTooLargeError",
        httpCode: 413,
      }),
    );
  });

  it("falls back to an inline Markdown table when a pie chart exceeds the SVG category cap", () => {
    const categoryCount = 25;
    const pieConfig: MultiQueryConfig = {
      title: "Requests by model",
      description: "",
      queries: [
        {
          id: "q1",
          label: "Count",
          view: "observations",
          dimensions: [{ field: "providedModelName" }],
          filters: [],
          metrics: [{ id: "m1", measure: "count", aggregation: "count" }],
        },
      ],
      display: { chartType: "PIE", rowLimit: 100 },
    };
    const pieSeries = Array.from({ length: categoryCount }, (_, index) => ({
      id: `q1.m1.model-${index + 1}`,
      label: `model-${index + 1}`,
      unit: "count" as const,
      aggregation: "count" as const,
      color: "var(--chart-1)",
      fillColor: "var(--chart-fill-1)",
    }));
    const pieRows = pieSeries.map((series) => ({
      seriesId: series.id,
      queryId: "q1",
      metricId: "m1",
      queryLabel: series.label,
      metricLabel: "Count",
      time: null,
      dimensions: { providedModelName: series.label },
      value: 10,
      unit: "count" as const,
    }));

    const result = buildReportMarkdownExport({
      snapshot: makeBaseSnapshot({
        documents: [
          {
            documentId: "main",
            title: "Main",
            properties: {},
            blocks: [
              {
                id: "pie-25",
                schema: "chart@1",
                props: { config: pieConfig, timeRange: TIME_RANGE },
              },
            ],
            resolvedBlocks: {
              "pie-25": {
                kind: "chart",
                status: "ready",
                config: makeTab("pie-25", pieConfig),
                timeRange: TIME_RANGE,
                result: {
                  series: pieSeries,
                  values: pieRows,
                  bucketTimes: [],
                  failures: [],
                  pending: false,
                  status: "complete",
                },
              },
            },
          },
        ],
      }),
      mode: "download",
    });

    expect(result.kind).toBe("markdown");
    if (result.kind !== "markdown") return;
    expect(result.markdown).toContain("| model-1 | 10 | 4.0% |");
    expect(result.markdown).toContain("| model-25 | 10 | 4.0% |");
  });

  it("resolves doc:, ./doc, and entity links for both inbox bundles and standalone copy exports", () => {
    const blocks: ReportBlock[] = [
      {
        id: "t-links",
        schema: "text@1",
        props: {},
        content: [
          {
            type: "paragraph",
            content: [
              {
                type: "text",
                text: "See details",
                marks: [{ type: "link", attrs: { href: "doc:doc-2#summary" } }],
              },
              { type: "text", text: ", " },
              {
                type: "text",
                text: "relative doc",
                marks: [{ type: "link", attrs: { href: "./doc-2" } }],
              },
              { type: "text", text: ", and " },
              {
                type: "text",
                text: "trace link",
                marks: [
                  {
                    type: "link",
                    attrs: { href: "/project/proj-1/traces/trace-123" },
                  },
                ],
              },
              { type: "text", text: "." },
            ],
          },
        ],
      },
    ];

    const snapshot = makeBaseSnapshot({
      appOrigin: "https://cloud.langfuse.com",
      basePath: "/app",
      layout: { kind: "inbox", documents: ["doc-1", "doc-2"] },
      documents: [
        {
          documentId: "doc-1",
          title: "Overview",
          properties: {},
          blocks,
          resolvedBlocks: {},
        },
        {
          documentId: "doc-2",
          title: "Latency Spike",
          properties: {},
          blocks: [],
          resolvedBlocks: {},
        },
      ],
    });

    const zipExport = buildReportMarkdownExport({ snapshot, mode: "download" });
    expect(zipExport.kind).toBe("zip");
    if (zipExport.kind !== "zip") return;
    const files = unzipSync(zipExport.bytes);
    const doc1Md = strFromU8(files["01-overview.md"]!);
    expect(doc1Md).toContain("[See details](./02-latency-spike.md#summary)");
    expect(doc1Md).toContain("[relative doc](./02-latency-spike.md)");
    expect(doc1Md).toContain(
      "[trace link](https://cloud.langfuse.com/app/project/proj-1/traces/trace-123)",
    );

    const copyExport = buildReportMarkdownExport({ snapshot, mode: "copy" });
    expect(copyExport.kind).toBe("markdown");
    if (copyExport.kind !== "markdown") return;
    expect(copyExport.markdown).toContain(
      "[See details](https://cloud.langfuse.com/app/project/proj-1/reports/rep-1/doc-2?revision=3#summary)",
    );
    expect(copyExport.markdown).toContain(
      "[trace link](https://cloud.langfuse.com/app/project/proj-1/traces/trace-123)",
    );
  });

  it("applies code marks innermost regardless of stored order and keeps emphasis spaces outside delimiters", () => {
    const blocks: ReportBlock[] = [
      {
        id: "t-marks",
        schema: "text@1",
        props: {},
        content: [
          {
            type: "paragraph",
            content: [
              {
                type: "text",
                text: "Root cause: ",
                marks: [{ type: "bold" }],
              },
              {
                type: "text",
                text: "getTrace",
                marks: [
                  { type: "link", attrs: { href: "https://example.com/docs" } },
                  { type: "bold" },
                  { type: "code" },
                ],
              },
            ],
          },
        ],
      },
    ];

    const result = buildReportMarkdownExport({
      snapshot: makeBaseSnapshot({
        documents: [
          {
            documentId: "main",
            title: "Marks",
            properties: {},
            blocks,
            resolvedBlocks: {},
          },
        ],
      }),
      mode: "download",
    });

    expect(result.kind).toBe("markdown");
    if (result.kind !== "markdown") return;
    expect(result.markdown).toContain(
      "**Root cause:** [**`getTrace`**](https://example.com/docs)",
    );
  });
});
