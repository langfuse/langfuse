import { type ReportBlock } from "../schema";

type TableBlockProps = Extract<ReportBlock, { schema: "table@1" }>["props"];
type LiveTableBlockProps = Extract<TableBlockProps, { source: unknown }>;

// TODO: Add an explicit discriminator field to `table@1` props in `reports/schema.ts`
// (static vs. live) so callers can narrow on a discriminant instead of checking `"source" in props`.
export function isLiveTableProps(
  props: TableBlockProps,
): props is LiveTableBlockProps {
  return "source" in props;
}
