import { describe, expect, it } from "vitest";
import { type ReportBlock } from "../../../../../schema";
import { extractReportHeadings } from "./extractReportHeadings";

function toJsonl(blocks: ReportBlock[]) {
  return blocks.map((block) => JSON.stringify(block)).join("\n");
}

describe("extractReportHeadings", () => {
  it("extracts headings in document order across text blocks and nested rows", () => {
    const blocks: ReportBlock[] = [
      {
        id: "intro",
        schema: "text@1",
        props: {},
        content: [
          {
            type: "heading",
            attrs: { level: 2 },
            content: [{ type: "text", text: "Executive summary" }],
          },
          {
            type: "paragraph",
            content: [{ type: "text", text: "Body copy." }],
          },
          {
            type: "heading",
            attrs: { level: 3 },
            content: [
              { type: "text", text: "Latency " },
              {
                type: "text",
                text: "breakdown",
                marks: [{ type: "bold" }],
              },
            ],
          },
        ],
      },
      {
        id: "details-row",
        schema: "row@1",
        props: {
          children: [
            {
              id: "evidence",
              schema: "text@1",
              props: {},
              content: [
                {
                  type: "heading",
                  attrs: { level: 3 },
                  content: [{ type: "text", text: "Evidence" }],
                },
              ],
            },
            {
              id: "next-steps",
              schema: "text@1",
              props: {},
              content: [
                {
                  type: "heading",
                  attrs: { level: 3 },
                  content: [{ type: "text", text: "Next steps" }],
                },
              ],
            },
          ],
        },
      },
    ];

    const { headings, headingIdsByPath } = extractReportHeadings(
      toJsonl(blocks),
    );

    expect(headings).toEqual([
      {
        id: "report-heading-executive-summary",
        text: "Executive summary",
        level: 2,
      },
      {
        id: "report-heading-latency-breakdown",
        text: "Latency breakdown",
        level: 3,
      },
      {
        id: "report-heading-evidence",
        text: "Evidence",
        level: 3,
      },
      {
        id: "report-heading-next-steps",
        text: "Next steps",
        level: 3,
      },
    ]);
    expect(headingIdsByPath.get("0.0")).toBe(
      "report-heading-executive-summary",
    );
    expect(headingIdsByPath.get("0.2")).toBe(
      "report-heading-latency-breakdown",
    );
    expect(headingIdsByPath.get("1.0.0")).toBe("report-heading-evidence");
    expect(headingIdsByPath.get("1.1.0")).toBe("report-heading-next-steps");
  });

  it("deduplicates repeated heading titles and skips empty headings", () => {
    const blocks: ReportBlock[] = [
      {
        id: "sections",
        schema: "text@1",
        props: {},
        content: [
          {
            type: "heading",
            attrs: { level: 2 },
            content: [{ type: "text", text: "Summary" }],
          },
          {
            type: "heading",
            attrs: { level: 2 },
            content: [{ type: "text", text: "   " }],
          },
          {
            type: "heading",
            attrs: { level: 3 },
            content: [{ type: "text", text: "Summary" }],
          },
          {
            type: "heading",
            attrs: { level: 3 },
            content: [{ type: "text", text: "Summary 2" }],
          },
          {
            type: "heading",
            attrs: { level: 3 },
            content: [{ type: "text", text: "---" }],
          },
        ],
      },
    ];

    const { headings } = extractReportHeadings(toJsonl(blocks));

    expect(headings).toEqual([
      { id: "report-heading-summary", text: "Summary", level: 2 },
      { id: "report-heading-summary-2", text: "Summary", level: 3 },
      { id: "report-heading-summary-2-2", text: "Summary 2", level: 3 },
      { id: "report-heading-4", text: "---", level: 3 },
    ]);
  });

  it("ignores invalid JSONL lines and returns empty list when no headings exist", () => {
    const invalidJsonl = [
      "not json",
      JSON.stringify({
        id: "p1",
        schema: "text@1",
        props: {},
        content: [
          {
            type: "paragraph",
            content: [{ type: "text", text: "Just a paragraph." }],
          },
        ],
      }),
    ].join("\n");

    const { headings, headingIdsByPath } = extractReportHeadings(invalidJsonl);

    expect(headings).toEqual([]);
    expect(headingIdsByPath.size).toBe(0);
  });
});
