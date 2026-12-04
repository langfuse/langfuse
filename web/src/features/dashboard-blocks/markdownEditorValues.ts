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
