import type { z } from "zod";
import type { dashboardMarkdownConfigSchema } from "@langfuse/shared/dashboards";

type MarkdownConfig = z.infer<typeof dashboardMarkdownConfigSchema>;

export function markdownEditorValues(initial: MarkdownConfig): MarkdownConfig {
  const title = initial.title
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[\\`*_[\]{}()#+.!<>|&~-]/g, "\\$&");
  return {
    title: "",
    content: title ? `## ${title}\n\n${initial.content}` : initial.content,
  };
}

export type Edit = { value: string; from: number; to: number };

/** Wraps the selection, or a placeholder word when nothing is selected. */
export function wrap(
  value: string,
  from: number,
  to: number,
  before: string,
  after: string,
  placeholder: string,
): Edit {
  const text = value.slice(from, to) || placeholder;
  return {
    value: value.slice(0, from) + before + text + after + value.slice(to),
    from: from + before.length,
    to: from + before.length + text.length,
  };
}

/** Puts a prefix on every line the selection touches. */
export function prefixLines(
  value: string,
  from: number,
  to: number,
  prefix: (index: number) => string,
): Edit {
  const start = from === 0 ? 0 : value.lastIndexOf("\n", from - 1) + 1;
  // A selection that ends on a line break does not reach into the next line.
  const last = to > from && value[to - 1] === "\n" ? to - 1 : to;
  const nextBreak = value.indexOf("\n", last);
  const end = nextBreak === -1 ? value.length : nextBreak;
  const lines = value
    .slice(start, end)
    .split("\n")
    .map((line, index) => prefix(index) + line)
    .join("\n");
  return {
    value: value.slice(0, start) + lines + value.slice(end),
    from: start + lines.length,
    to: start + lines.length,
  };
}
