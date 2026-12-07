import { type DataCardActions } from "@/src/components/design-system/DataCard/DataCard";
import { TableSearchBar } from "@/src/features/search-bar/components/TableSearchBar";
import { VIEW_FILTER_REGISTRY } from "../data/filterRegistry";
import { type ViewBlock } from "@/src/features/views/definition/schema";
import { useViewRuntime } from "@/src/features/views/runtime";
import { BlockFrame } from "./BlockFrame";

/** A control output; consumers opt in through their filterSource reference. */
export function FilterBlock({
  block,
  actions,
}: {
  block: Extract<ViewBlock, { kind: "filter" }>;
  actions?: DataCardActions;
}) {
  const { projectId, page, filterValues, setFilterValue } = useViewRuntime();
  const consumers = [
    ...page.requests
      .filter(
        (request) =>
          "filterSource" in request && request.filterSource === block.id,
      )
      .map((request) => request.label),
    ...page.tabs.flatMap((tab) =>
      tab.blocks
        .filter(
          (widget) =>
            "filterSource" in widget && widget.filterSource === block.id,
        )
        .map((widget) => widget.title),
    ),
  ];
  return (
    <BlockFrame title={block.title} actions={actions}>
      <div className="ph-no-capture flex flex-col gap-1">
        <TableSearchBar
          projectId={projectId}
          tableName={`view-${page.id}-${block.id}`}
          registry={VIEW_FILTER_REGISTRY}
          filterState={filterValues[block.id] ?? []}
          setFilterState={(filters) => setFilterValue(block.id, filters)}
          observed={undefined}
          isV4
          inset
        />
        <p className="text-muted-foreground text-xs">
          {consumers.length > 0
            ? `Connected to ${consumers.join(", ")}`
            : "No connections. Connect this widget to a request in Data map."}
        </p>
      </div>
    </BlockFrame>
  );
}
