import { describe, expect, it } from "vitest";
import { type ReportBlock } from "../../../../../schema";
import { extractReportTocItems } from "./extractReportTocItems";

function toJsonl(blocks: ReportBlock[]) {
  return blocks.map((block) => JSON.stringify(block)).join("\n");
}

describe("extractReportTocItems", () => {
  it("extracts headings and top-level CTA blocks in document order with previews", () => {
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
        id: "cta-edit-prompt",
        schema: "cta@1",
        props: {
          title: "Update the refund prompt",
          description: "Draft support/refund-v2 and add an evaluator.",
          action: {
            kind: "halo",
            prompt: "Update support/refund-v2.",
          },
        },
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
              id: "nested-cta",
              schema: "cta@1",
              props: {
                title: "Nested CTA should be ignored",
                action: {
                  kind: "coding_agent",
                  prompt: "Ignored because nested CTAs are unsupported.",
                },
              },
            },
          ],
        },
      },
      {
        id: "cta-fix-adapter",
        schema: "cta@1",
        props: {
          title: "Treat not_found as terminal",
          action: {
            kind: "coding_agent",
            prompt: "Return not_found as terminal.",
          },
        },
      },
    ];

    const { items, tocIdsByPath } = extractReportTocItems(toJsonl(blocks));

    expect(items).toEqual([
      {
        kind: "heading",
        id: "report-heading-executive-summary",
        text: "Executive summary",
        level: 2,
        preview: "Body copy.",
      },
      {
        kind: "heading",
        id: "report-heading-latency-breakdown",
        text: "Latency breakdown",
        level: 3,
        preview: null,
      },
      {
        kind: "cta",
        id: "cta-edit-prompt",
        text: "Update the refund prompt",
        actionKind: "halo",
        preview: "Draft support/refund-v2 and add an evaluator.",
      },
      {
        kind: "heading",
        id: "report-heading-evidence",
        text: "Evidence",
        level: 3,
        preview: null,
      },
      {
        kind: "cta",
        id: "cta-fix-adapter",
        text: "Treat not_found as terminal",
        actionKind: "coding_agent",
        preview: null,
      },
    ]);
    expect(tocIdsByPath.get("0.0")).toBe("report-heading-executive-summary");
    expect(tocIdsByPath.get("0.2")).toBe("report-heading-latency-breakdown");
    expect(tocIdsByPath.get("1")).toBe("cta-edit-prompt");
    expect(tocIdsByPath.get("2.0.0")).toBe("report-heading-evidence");
    expect(tocIdsByPath.get("2.1")).toBeUndefined();
    expect(tocIdsByPath.get("3")).toBe("cta-fix-adapter");
  });

  it("deduplicates repeated heading and CTA IDs and skips empty headings", () => {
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
      {
        id: "report-heading-summary",
        schema: "cta@1",
        props: {
          title: "Colliding CTA ID",
          action: { kind: "halo", prompt: "Follow up." },
        },
      },
    ];

    const { items } = extractReportTocItems(toJsonl(blocks));

    expect(items).toEqual([
      {
        kind: "heading",
        id: "report-heading-summary",
        text: "Summary",
        level: 2,
        preview: null,
      },
      {
        kind: "heading",
        id: "report-heading-summary-2",
        text: "Summary",
        level: 3,
        preview: null,
      },
      {
        kind: "heading",
        id: "report-heading-summary-2-2",
        text: "Summary 2",
        level: 3,
        preview: null,
      },
      {
        kind: "heading",
        id: "report-heading-4",
        text: "---",
        level: 3,
        preview: null,
      },
      {
        kind: "cta",
        id: "report-heading-summary-3",
        text: "Colliding CTA ID",
        actionKind: "halo",
        preview: null,
      },
    ]);
  });

  it("ignores invalid JSONL lines and returns empty list when no TOC items exist", () => {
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

    const { items, tocIdsByPath } = extractReportTocItems(invalidJsonl);

    expect(items).toEqual([]);
    expect(tocIdsByPath.size).toBe(0);
  });
});
