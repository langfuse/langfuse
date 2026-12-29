import { expect, it } from "vitest";
import { reportTextSchema } from "./reportTextSchema";
import { StoredReportBlockSchema } from "./schema";

it("round-trips text@1 content through the editor schema", () => {
  const block = {
    id: "summary",
    schema: "text@1",
    props: {},
    content: [
      {
        type: "ordered_list",
        attrs: { order: 3 },
        content: [
          {
            type: "list_item",
            content: [
              {
                type: "paragraph",
                content: [
                  {
                    type: "text",
                    text: "Evidence",
                    marks: [
                      { type: "strong" },
                      {
                        type: "link",
                        attrs: { href: "/report", title: null },
                      },
                    ],
                  },
                  {
                    type: "image",
                    attrs: { src: "/chart.png", alt: "Chart", title: null },
                  },
                ],
              },
              {
                type: "bullet_list",
                content: [
                  { type: "list_item", content: [{ type: "paragraph" }] },
                ],
              },
            ],
          },
        ],
      },
      { type: "code_block", content: [{ type: "text", text: "a\nb" }] },
    ],
  };

  const doc = reportTextSchema.nodeFromJSON({
    type: "doc",
    content: block.content,
  });
  doc.check();
  expect(
    StoredReportBlockSchema.parse({ ...block, content: doc.toJSON().content }),
  ).toEqual(block);
});

it("accepts empty text blocks and rejects invalid block nesting", () => {
  reportTextSchema.nodeFromJSON({ type: "doc", content: [] }).check();
  const invalid = reportTextSchema.nodeFromJSON({
    type: "doc",
    content: [{ type: "list_item", content: [{ type: "paragraph" }] }],
  });
  expect(() => invalid.check()).toThrow();
});
