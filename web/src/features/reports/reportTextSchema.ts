import { Schema } from "prosemirror-model";

// The editor and draft validation share the text@1 document grammar.
export const reportTextSchema = new Schema({
  nodes: {
    doc: { content: "block*" },
    paragraph: { group: "block", content: "inline*" },
    heading: {
      group: "block",
      content: "inline*",
      attrs: {
        level: {
          validate(value: unknown) {
            if (
              typeof value !== "number" ||
              !Number.isInteger(value) ||
              value < 1 ||
              value > 6
            ) {
              throw new RangeError("Heading level must be between 1 and 6.");
            }
          },
        },
      },
    },
    code_block: {
      group: "block",
      content: "text*",
      marks: "",
      code: true,
    },
    horizontal_rule: { group: "block" },
    blockquote: { group: "block", content: "block+" },
    bullet_list: { group: "block", content: "list_item+" },
    ordered_list: {
      group: "block",
      content: "list_item+",
      attrs: {
        order: {
          default: 1,
          validate(value: unknown) {
            if (
              typeof value !== "number" ||
              !Number.isInteger(value) ||
              value < 0
            ) {
              throw new RangeError("List order must be a nonnegative integer.");
            }
          },
        },
      },
    },
    list_item: { content: "paragraph block*" },
    text: { group: "inline" },
    hard_break: { inline: true, group: "inline" },
    image: {
      inline: true,
      group: "inline",
      attrs: {
        src: { validate: "string" },
        alt: { default: null, validate: "string|null" },
        title: { default: null, validate: "string|null" },
      },
    },
  },
  marks: {
    bold: {},
    strong: {},
    em: {},
    code: { code: true },
    link: {
      attrs: {
        href: { validate: "string" },
        title: { default: null, validate: "string|null" },
      },
    },
  },
});
