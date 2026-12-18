import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inflateSync } from "node:zlib";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import {
  type MultiQueryConfig,
  type MultiQueryTab,
} from "@langfuse/shared/dashboards";
import { type ReportBlock } from "@/src/features/reports/schema";
import { type ReportExportSnapshot } from "@/src/features/reports/server/fns/buildReportMarkdownExport";
import { buildReportPdfExport } from "@/src/features/reports/server/fns/buildReportPdfExport";
import { configureBundledFontconfig } from "@/src/features/reports/server/fns/configureBundledFontconfig";
import { renderReportChartPng } from "@/src/features/reports/server/fns/renderReportChartPng";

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

function decodePdfText(stream: string): string {
  const lines: string[] = [];
  for (const match of stream.matchAll(/\[([\s\S]*?)\]\s*TJ/g)) {
    const inner = match[1] ?? "";
    let line = "";
    for (const hexMatch of inner.matchAll(/<([0-9a-fA-F]+)>/g)) {
      line += Buffer.from(hexMatch[1]!, "hex").toString("latin1");
    }
    if (line.length > 0) lines.push(line);
  }
  return lines.join("\n");
}

function extractPdfContent(bytes: Buffer): {
  raw: string;
  text: string;
  pageCount: number;
} {
  const raw = bytes.toString("latin1");
  const pageMatches = raw.match(/\/Type\s+\/Page\b(?!s)/g);
  const pageCount = pageMatches ? pageMatches.length : 0;

  const decodedParts: string[] = [];
  let cursor = 0;
  while (cursor < bytes.length) {
    const streamStart = bytes.indexOf("stream\n", cursor, "latin1");
    if (streamStart === -1) break;
    const dataStart = streamStart + "stream\n".length;
    const streamEnd = bytes.indexOf("\nendstream", dataStart, "latin1");
    if (streamEnd === -1) break;
    const slice = bytes.subarray(dataStart, streamEnd);
    try {
      decodedParts.push(inflateSync(slice).toString("latin1"));
    } catch {
      decodedParts.push(slice.toString("latin1"));
    }
    cursor = streamEnd + "\nendstream".length;
  }

  return {
    raw,
    text: decodePdfText(decodedParts.join("\n")),
    pageCount,
  };
}

function makeRichSnapshot(
  overrides: Partial<ReportExportSnapshot> = {},
): ReportExportSnapshot {
  const lineConfig: MultiQueryConfig = {
    title: "Request latency",
    description: "",
    queries: [
      {
        id: "q1",
        label: "p95 latency",
        view: "observations",
        dimensions: [],
        filters: [],
        metrics: [{ id: "m1", measure: "latency", aggregation: "p95" }],
      },
    ],
    display: { chartType: "LINE_TIME_SERIES" },
  };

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
            { type: "text", text: "/api/chat", marks: [{ type: "code" }] },
            { type: "text", text: ". See " },
            {
              type: "text",
              text: "runbook",
              marks: [
                {
                  type: "link",
                  attrs: { href: "https://example.com/runbook" },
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
          content: [{ type: "text", text: "SELECT count(*) FROM traces;" }],
        },
        {
          type: "blockquote",
          content: [
            {
              type: "paragraph",
              content: [{ type: "text", text: "Quoted incident summary." }],
            },
          ],
        },
        {
          type: "bullet_list",
          content: [
            {
              type: "list_item",
              content: [
                {
                  type: "paragraph",
                  content: [{ type: "text", text: "First bullet item" }],
                },
              ],
            },
          ],
        },
        {
          type: "horizontal_rule",
        },
      ],
    },
    {
      id: "table-1",
      schema: "table@1",
      props: {
        columns: ["Endpoint", "Status"],
        rows: [
          { id: "r1", cells: ["/api/chat", "Degraded"] },
          { id: "r2", cells: ["/api/health", "Healthy"] },
        ],
      },
    },
    {
      id: "chart-1",
      schema: "chart@1",
      props: {
        config: lineConfig,
        timeRange: TIME_RANGE,
      },
    },
    {
      id: "cta-1",
      schema: "cta@1",
      props: {
        title: "Investigate timeout spike",
        description: "Open the slowest traces in Halo.",
        action: { kind: "halo", prompt: "Inspect slowest traces" },
      },
    },
  ];

  return {
    projectId: "proj-1",
    reportId: "rep-1",
    title: "Weekly Latency Report",
    revision: 3,
    editedAt: new Date("2026-12-15T10:30:00.000Z"),
    appOrigin: "https://cloud.langfuse.com",
    basePath: "",
    layout: { kind: "default" },
    documents: [
      {
        documentId: "main",
        title: "Weekly Latency Report",
        properties: {},
        blocks,
        resolvedBlocks: {
          "chart-1": {
            kind: "chart",
            status: "ready",
            config: makeTab("q1", lineConfig),
            timeRange: TIME_RANGE,
            result: {
              status: "complete",
              failures: [],
              pending: false,
              bucketTimes: [
                "2026-12-09T00:00:00.000Z",
                "2026-12-09T12:00:00.000Z",
                "2026-12-10T00:00:00.000Z",
              ],
              series: [
                {
                  id: "q1:m1",
                  label: "p95 latency",
                  aggregation: "p95",
                  color: "hsl(var(--chart-1))",
                  fillColor: "hsl(var(--chart-fill-1))",
                  unit: "milliseconds",
                },
              ],
              values: [
                {
                  seriesId: "q1:m1",
                  queryId: "q1",
                  queryLabel: "p95 latency",
                  metricId: "m1",
                  metricLabel: "p95 latency",
                  dimensions: {},
                  time: "2026-12-09T00:00:00.000Z",
                  value: 420,
                  unit: "milliseconds",
                },
                {
                  seriesId: "q1:m1",
                  queryId: "q1",
                  queryLabel: "p95 latency",
                  metricId: "m1",
                  metricLabel: "p95 latency",
                  dimensions: {},
                  time: "2026-12-09T12:00:00.000Z",
                  value: 1280,
                  unit: "milliseconds",
                },
                {
                  seriesId: "q1:m1",
                  queryId: "q1",
                  queryLabel: "p95 latency",
                  metricId: "m1",
                  metricLabel: "p95 latency",
                  dimensions: {},
                  time: "2026-12-10T00:00:00.000Z",
                  value: 610,
                  unit: "milliseconds",
                },
              ],
            },
          },
        },
      },
    ],
    ...overrides,
  };
}

describe("buildReportPdfExport", () => {
  it("builds a valid PDF for a default report with rich prose, tables, raster PNG charts, and safe links", async () => {
    const artifact = await buildReportPdfExport({
      snapshot: makeRichSnapshot(),
    });

    expect(artifact.kind).toBe("pdf");
    expect(artifact.filename).toBe("weekly-latency-report.pdf");
    expect(artifact.bytes.subarray(0, 5).toString("latin1")).toBe("%PDF-");

    const { raw, text, pageCount } = extractPdfContent(artifact.bytes);
    expect(pageCount).toBeGreaterThanOrEqual(1);
    expect(raw).toContain("https://example.com/runbook");
    // Only the single link run itself should get a /URI annotation — trailing
    // plain text in the same paragraph must not inherit the link.
    expect(
      raw.match(/\/URI\s*\(https:\/\/example\.com\/runbook\)/g),
    ).toHaveLength(1);
    expect(raw).not.toContain("javascript:alert");
    expect(raw).toContain("/Subtype /Image");
    expect(text).toContain("Weekly Latency Report");
    expect(text).toContain("Key findings");
    expect(text).toContain("/api/chat");
    expect(text).toContain("Continue in Halo");
    expect(text).toContain("Page 1 of");
  });

  it("builds a combined multi-page PDF for inbox reports with a summary index page and per-document pages", async () => {
    const inboxSnapshot: ReportExportSnapshot = {
      projectId: "proj-1",
      reportId: "rep-inbox",
      title: "Support Queue",
      revision: 2,
      editedAt: new Date("2026-12-15T12:00:00.000Z"),
      appOrigin: "https://cloud.langfuse.com",
      basePath: "",
      layout: {
        kind: "inbox",
        documents: ["doc-1", "doc-2"],
        propertyDisplay: [
          {
            key: "severity",
            label: "Severity",
            options: [
              { value: "P1", tone: "danger" },
              { value: "P2", tone: "warning" },
            ],
          },
        ],
      },
      documents: [
        {
          documentId: "doc-1",
          title: "Slow checkout responses",
          properties: { severity: "P1" },
          blocks: [
            {
              id: "b1",
              schema: "text@1",
              props: {},
              content: [
                {
                  type: "paragraph",
                  content: [
                    { type: "text", text: "See also " },
                    {
                      type: "text",
                      text: "second issue",
                      marks: [{ type: "link", attrs: { href: "doc:doc-2" } }],
                    },
                  ],
                },
              ],
            },
          ],
          resolvedBlocks: {},
        },
        {
          documentId: "doc-2",
          title: "Duplicate refund emails",
          properties: { severity: "P2" },
          blocks: [
            {
              id: "b2",
              schema: "text@1",
              props: {},
              content: [
                {
                  type: "paragraph",
                  content: [
                    { type: "text", text: "Retry loop triggered twice." },
                  ],
                },
              ],
            },
          ],
          resolvedBlocks: {},
        },
      ],
    };

    const artifact = await buildReportPdfExport({ snapshot: inboxSnapshot });

    expect(artifact.filename).toBe("support-queue.pdf");
    expect(artifact.bytes.subarray(0, 5).toString("latin1")).toBe("%PDF-");

    const { raw, text, pageCount } = extractPdfContent(artifact.bytes);
    // Page 1 = index/summary, Page 2 = doc-1, Page 3 = doc-2
    expect(pageCount).toBe(3);
    expect(raw).toContain("doc_1");
    expect(raw).toContain("doc_2");
    expect(text).toContain("Contents");
    expect(text).toContain("Slow checkout responses");
    expect(text).toContain("Duplicate refund emails");
    expect(text).toContain("1 of 2");
    expect(text).toContain("2 of 2");
  });

  it("renders unavailable fallbacks cleanly for unpermitted or v3 live blocks", async () => {
    const snapshot = makeRichSnapshot();
    snapshot.documents[0].resolvedBlocks = {
      "chart-1": {
        kind: "chart",
        status: "unavailable",
        reason: "Chart unavailable (requires v4 events mode).",
      },
    };

    const artifact = await buildReportPdfExport({ snapshot });
    const { text } = extractPdfContent(artifact.bytes);
    expect(text).toContain("Chart unavailable (requires v4 events mode).");
  });

  it("renders chart PNGs at 2x DPI with Unicode titles and embeds them in the PDF", async () => {
    const snapshot = makeRichSnapshot();
    const resolved = snapshot.documents[0].resolvedBlocks["chart-1"];
    expect(resolved?.kind).toBe("chart");
    if (!resolved || resolved.kind !== "chart" || resolved.status !== "ready") {
      throw new Error("Expected ready chart fixture");
    }

    const rendered = await renderReportChartPng({
      title: "Latency ≤ 500ms → SLA ↔ target",
      config: resolved.config,
      timeRange: resolved.timeRange,
      result: resolved.result,
    });
    expect(rendered).not.toBeNull();
    expect(rendered!.png.subarray(0, 8)).toEqual(
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    );
    expect(rendered!.width).toBe(720);
    expect(rendered!.pixelWidth).toBe(1440);
    expect(rendered!.pixelHeight).toBe(Math.round(rendered!.height * 2));

    // Verify chart title text actually rasterized (non-blank header band) so
    // missing fontconfig/TTF assets cannot silently pass as blank PNGs.
    const { data: pixels, info } = await sharp(rendered!.png)
      .raw()
      .toBuffer({ resolveWithObject: true });
    let darkTitlePixels = 0;
    const headerBottom = Math.min(info.height, 120);
    for (let y = 20; y < headerBottom; y += 1) {
      for (let x = 20; x < info.width - 20; x += 1) {
        const idx = (y * info.width + x) * info.channels;
        if (
          pixels[idx]! < 100 &&
          pixels[idx + 1]! < 100 &&
          pixels[idx + 2]! < 100
        ) {
          darkTitlePixels += 1;
        }
      }
    }
    expect(darkTitlePixels).toBeGreaterThan(200);

    const chartBlock = snapshot.documents[0].blocks.find(
      (block): block is Extract<ReportBlock, { schema: "chart@1" }> =>
        typeof block === "object" &&
        block !== null &&
        "schema" in block &&
        block.schema === "chart@1",
    );
    expect(chartBlock).toBeDefined();
    chartBlock!.props.config.title = "Latency ≤ 500ms → SLA ↔ target";

    const artifact = await buildReportPdfExport({ snapshot });
    expect(artifact.bytes.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    const { raw } = extractPdfContent(artifact.bytes);
    expect(raw).toContain("/Subtype /Image");
  });

  it("preserves pre-existing FONTCONFIG_FILE include across repeated calls from separate bundles", () => {
    const globalKey = Symbol.for(
      "langfuse.reports.bundledFontconfigConfigured",
    );
    const globalState = globalThis as Record<PropertyKey, unknown>;
    const configPath = join(tmpdir(), "langfuse-report-fonts.conf");
    const prevEnv = process.env.FONTCONFIG_FILE;
    const prevFlag = globalState[globalKey];
    const prevContent = existsSync(configPath)
      ? readFileSync(configPath, "utf8")
      : null;

    try {
      delete globalState[globalKey];
      process.env.FONTCONFIG_FILE = "/etc/fonts/custom-test.conf";
      configureBundledFontconfig();

      // Simulate a second Next.js bundle with fresh module/global state seeing
      // FONTCONFIG_FILE already pointing at the generated wrapper file.
      delete globalState[globalKey];
      configureBundledFontconfig();

      const written = readFileSync(configPath, "utf8");
      expect(written).toContain(
        '<include ignore_missing="yes">/etc/fonts/custom-test.conf</include>',
      );
    } finally {
      if (prevEnv === undefined) {
        delete process.env.FONTCONFIG_FILE;
      } else {
        process.env.FONTCONFIG_FILE = prevEnv;
      }
      if (prevFlag === undefined) {
        delete globalState[globalKey];
      } else {
        globalState[globalKey] = prevFlag;
      }
      if (prevContent !== null) {
        writeFileSync(configPath, prevContent, "utf8");
      }
    }
  });
});
