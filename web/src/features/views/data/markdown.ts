import { DEFAULT_MARKDOWN_RENDER_CHARACTER_LIMIT } from "@/src/components/ui/markdown-render-limits";
import { VIEW_LIMITS } from "@/src/features/views/definition/schema";
import { type DataTable } from "./table";
import { type PageParams } from "./template";

/** Keep result values separate from the authored Markdown until after parsing. */
export function prepareMarkdown(
  content: string,
  params: PageParams,
  table?: DataTable,
  renderRows: "first" | "each" = "first",
) {
  const bindings: Record<string, string> = { ...params };
  if (!table) return { content, bindings };
  bindings["rows.length"] = String(table.rows.length);
  const rows =
    renderRows === "each"
      ? table.rows.slice(
          0,
          Math.max(
            1,
            Math.floor(
              DEFAULT_MARKDOWN_RENDER_CHARACTER_LIMIT /
                Math.max(1, content.length + 2),
            ),
          ),
        )
      : [table.rows[0] ?? {}];
  const parts = rows.map((row, index) => {
    const prefix = renderRows === "each" ? `row${index}` : "row";
    for (const column of table.columns) {
      const raw = row[column.key];
      const value = raw === undefined || raw === null ? "—" : String(raw);
      bindings[`${prefix}.${column.key}`] =
        value.length > VIEW_LIMITS.maxMarkdownLength
          ? `${value.slice(0, VIEW_LIMITS.maxMarkdownLength - 1)}…`
          : value;
    }
    return renderRows === "each"
      ? content.replace(/\{\{\s*row\./g, `{{${prefix}.`)
      : content;
  });
  return { content: parts.join("\n\n"), bindings };
}
