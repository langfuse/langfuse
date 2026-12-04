import { DashboardMarkdown } from "@/src/features/dashboard-blocks/DashboardMarkdown";
import { type DataCardActions } from "@/src/components/design-system/DataCard/DataCard";
import { type ViewBlock } from "@/src/features/views/definition/schema";
import { resolveTemplate } from "@/src/features/views/data/template";
import { useViewRuntime } from "@/src/features/views/runtime";
import { prepareMarkdown } from "@/src/features/views/data/markdown";
import { BlockFrame, nodeStatus } from "./BlockFrame";

export function MarkdownBlock({
  block,
  actions,
}: {
  block: Extract<ViewBlock, { kind: "markdown" }>;
  actions?: DataCardActions;
}) {
  const { params, nodes } = useViewRuntime();
  const node = block.input ? nodes.get(block.input) : undefined;
  const status = block.input ? nodeStatus(node) : null;
  const prepared = prepareMarkdown(
    block.content,
    params,
    node?.table,
    block.renderRows,
  );
  if (status && status.status !== "empty")
    return (
      <div className="ph-no-capture">
        <BlockFrame
          title={resolveTemplate(block.title, params)}
          actions={actions}
        >
          <BlockFrame.Status {...status} />
        </BlockFrame>
      </div>
    );
  return (
    <DashboardMarkdown
      title={resolveTemplate(block.title, params)}
      content={prepared.content}
      textBindings={prepared.bindings}
      actions={actions}
    />
  );
}
