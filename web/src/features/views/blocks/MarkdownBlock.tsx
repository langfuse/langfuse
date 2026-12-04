import { DashboardMarkdown } from "@/src/features/dashboard-blocks/DashboardMarkdown";
import { type DataCardActions } from "@/src/components/design-system/DataCard/DataCard";
import { type ViewBlock } from "@/src/features/views/definition/schema";
import { resolveTemplate } from "@/src/features/views/data/template";
import { useViewRuntime } from "@/src/features/views/runtime";

export function MarkdownBlock({
  block,
  actions,
}: {
  block: Extract<ViewBlock, { kind: "markdown" }>;
  actions?: DataCardActions;
}) {
  const { params } = useViewRuntime();
  return (
    <DashboardMarkdown
      title={resolveTemplate(block.title, params)}
      content={resolveTemplate(block.content, params)}
      actions={actions}
    />
  );
}
