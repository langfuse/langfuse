import { describe, expect, it } from "vitest";
import { extractReportPreview } from "@/src/features/reports/server/fns/extractReportPreview";

describe("extractReportPreview", () => {
  it("extracts headings, plain-text excerpt, and chart/table flags including blocks inside row@1", () => {
    const blocks = [
      {
        schema: "text@1",
        id: "intro",
        props: {},
        content: [
          {
            type: "heading",
            attrs: { level: 1 },
            content: [{ type: "text", text: "Latency regression summary" }],
          },
          {
            type: "paragraph",
            content: [
              {
                type: "text",
                text: "Production p95 latency rose 34% after the reranker rollout.",
              },
            ],
          },
          {
            type: "heading",
            attrs: { level: 2 },
            content: [{ type: "text", text: "Root cause" }],
          },
          {
            type: "heading",
            attrs: { level: 2 },
            content: [{ type: "text", text: "Ignored third heading" }],
          },
        ],
      },
      {
        schema: "row@1",
        id: "metrics-row",
        props: {
          children: [
            {
              schema: "chart@1",
              id: "latency-chart",
              props: {
                config: {
                  title: "p95 latency",
                  description: "",
                  queries: [
                    {
                      id: "a",
                      label: "Latency",
                      view: "observations",
                      dimensions: [],
                      filters: [],
                      metrics: [
                        {
                          id: "latency",
                          measure: "latency",
                          aggregation: "p95",
                        },
                      ],
                    },
                  ],
                  display: { chartType: "LINE_TIME_SERIES" },
                },
                timeRange: {
                  fromTimestamp: "2026-11-18T09:00:00Z",
                  toTimestamp: "2026-11-18T16:00:00Z",
                },
              },
            },
            {
              schema: "table@1",
              id: "evidence-table",
              props: {
                columns: ["Issue"],
                rows: [{ id: "row-1", cells: ["SUP-184"] }],
              },
            },
          ],
        },
      },
    ];

    expect(
      extractReportPreview({
        blocks,
        layoutKind: "inbox",
        documentCount: 4,
      }),
    ).toEqual({
      headings: ["Latency regression summary", "Root cause"],
      excerpt: "Production p95 latency rose 34% after the reranker rollout.",
      includesChart: true,
      includesTable: true,
      documentCount: 4,
      layoutKind: "inbox",
    });
  });

  it("truncates long excerpts and handles empty or malformed block payloads", () => {
    const longParagraph = "a".repeat(260);
    const preview = extractReportPreview({
      blocks: [
        { invalid: true },
        {
          schema: "text@1",
          id: "long",
          props: {},
          content: [
            {
              type: "paragraph",
              content: [{ type: "text", text: longParagraph }],
            },
          ],
        },
      ],
      layoutKind: "default",
      documentCount: 1,
    });

    expect(preview.excerpt).toHaveLength(200);
    expect(preview.excerpt?.endsWith("\u2026")).toBe(true);
    expect(preview.includesChart).toBe(false);
    expect(preview.includesTable).toBe(false);

    expect(
      extractReportPreview({
        blocks: null,
        layoutKind: "default",
        documentCount: 1,
      }),
    ).toEqual({
      headings: [],
      excerpt: null,
      includesChart: false,
      includesTable: false,
      documentCount: 1,
      layoutKind: "default",
    });
  });
});
