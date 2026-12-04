import { PlusIcon } from "@langfuse/icons";
import { DropdownMenu } from "@/src/components/design-system/DropdownMenu/DropdownMenu";
import { Button } from "@/src/components/design-system/Button/Button";
import {
  acceptsDataInput,
  type ViewBlock,
  type ViewPage,
  type ViewRequest,
  type ViewTransform,
} from "@/src/features/views/definition/schema";
import {
  BLOCK_CATALOG,
  REQUEST_CATALOG,
  TRANSFORM_CATALOG,
} from "@/src/features/views/catalog";
import { type DataNodeState } from "@/src/features/views/data/useViewData";
import { RESOURCE_CATALOG } from "@/src/features/views/data/resources";
import { useViewRuntime } from "@/src/features/views/runtime";
import { PatcherCanvas, type PatcherCanvasNode } from "./PatcherCanvas";
import {
  connectPatch,
  connectionError,
  disconnectPatch,
  type PatchConnection,
} from "./patchConnections";

export type MapSelection =
  | { type: "node"; id: string }
  | { type: "block"; id: string }
  | null;

function statusText(node: DataNodeState | undefined): string {
  if (!node) return "Not connected";
  if (node.status === "waiting") return "Waiting for the page parameter";
  if (node.status === "loading") return "Loading";
  if (node.status === "error") return node.error || "Failed";
  const rows = `${node.table.rows.length} rows`;
  return node.durationMs === undefined
    ? rows
    : `${rows} · ${node.durationMs} ms`;
}

function requestDetail(request: ViewRequest) {
  if (request.kind === "metrics")
    return `${request.view} · ${request.metrics.map((metric) => metric.as).join(", ")}`;
  if (request.kind === "observations")
    return `Latest ${request.limit} observations`;
  if (request.kind === "sample") return `Demo dataset · ${request.dataset}`;
  if (request.kind === "resource")
    return RESOURCE_CATALOG[request.resource].label;
  return `Trace · ${request.traceId}`;
}

function widgetDetail(block: ViewBlock) {
  if (block.kind === "filter") return "Selection → request filters";
  if (acceptsDataInput(block)) {
    if (block.input) return `Source · ${block.input}`;
    return block.kind === "markdown"
      ? "Static text or query results"
      : "Connect a rows output";
  }
  if (block.kind === "eventsTable") return "Built-in observation data";
  return `Trace · ${block.traceId}`;
}

/** Adapts the saved definition to sockets; JSON references remain the only cable state. */
export function DataMap({
  tabId,
  onSelect,
  onAddRequest,
  onAddTransform,
  onPageChange,
}: {
  tabId: string;
  onSelect: (selection: MapSelection) => void;
  onAddRequest: (kind: ViewRequest["kind"]) => void;
  onAddTransform: (kind: ViewTransform["kind"]) => void;
  onPageChange: (page: ViewPage) => void;
}) {
  const { page, nodes, filterValues } = useViewRuntime();
  const tab = page.tabs.find((item) => item.id === tabId) ?? page.tabs[0]!;
  const filters = page.tabs.flatMap((item) =>
    item.blocks.filter((block) => block.kind === "filter"),
  );
  const blocks = tab.blocks.filter((block) => block.kind !== "filter");
  const offset = filters.length > 0 ? 320 : 0;
  const modules: PatcherCanvasNode[] = [
    ...filters.map((block, index): PatcherCanvasNode => ({
      id: `block:${block.id}`,
      title: block.title,
      category: "filter",
      detail: widgetDetail(block),
      status: `${(filterValues[block.id] ?? block.defaultFilters ?? []).length} active filters`,
      error: false,
      inputs: [],
      output: "filters",
      position: { x: 32, y: 32 + index * 224 },
    })),
    ...page.requests.map((request, index): PatcherCanvasNode => ({
      id: request.id,
      title: request.label,
      category: "request",
      detail: requestDetail(request),
      status: statusText(nodes.get(request.id)),
      error: nodes.get(request.id)?.status === "error",
      inputs:
        request.kind === "trace" ||
        (request.kind === "resource" &&
          !RESOURCE_CATALOG[request.resource].supportsFilters)
          ? []
          : [{ port: "filters", label: "Filters", type: "filters" }],
      output: "rows",
      position: { x: 32 + offset, y: 32 + index * 224 },
    })),
    ...page.transforms.map((transform, index): PatcherCanvasNode => ({
      id: transform.id,
      title: transform.label,
      category: "transform",
      detail: TRANSFORM_CATALOG[transform.kind].label,
      status: statusText(nodes.get(transform.id)),
      error: nodes.get(transform.id)?.status === "error",
      inputs:
        transform.kind === "join"
          ? [
              { port: "left", label: "Left rows", type: "rows" },
              { port: "right", label: "Right rows", type: "rows" },
            ]
          : [{ port: "input", label: "Rows", type: "rows" }],
      output: "rows",
      position: { x: 352 + offset, y: 32 + index * 224 },
    })),
    ...blocks.map((block, index): PatcherCanvasNode => {
      const source =
        acceptsDataInput(block) && block.input
          ? nodes.get(block.input)
          : undefined;
      let status = "Ready";
      let inputs: PatcherCanvasNode["inputs"] = [];
      if (acceptsDataInput(block)) {
        status = source ? statusText(source) : "Not connected";
        if (block.kind === "markdown" && !block.input) status = "Ready";
        inputs = [{ port: "input", label: "Rows", type: "rows" }];
      } else if (block.kind === "eventsTable") {
        inputs = [{ port: "filters", label: "Filters", type: "filters" }];
      }
      return {
        id: `block:${block.id}`,
        title: block.title || BLOCK_CATALOG[block.kind].label,
        category: "widget",
        detail: widgetDetail(block),
        status,
        error: source?.status === "error",
        inputs,
        output: null,
        position: {
          x: (page.transforms.length > 0 ? 672 : 352) + offset,
          y: 32 + index * 224,
        },
      };
    }),
  ];
  const cables: PatchConnection[] = [
    ...page.requests.flatMap((request): PatchConnection[] =>
      "filterSource" in request && request.filterSource
        ? [
            {
              sourceId: `block:${request.filterSource}`,
              targetId: request.id,
              port: "filters",
            },
          ]
        : [],
    ),
    ...page.transforms.flatMap((transform): PatchConnection[] =>
      transform.kind === "join"
        ? [
            { sourceId: transform.left, targetId: transform.id, port: "left" },
            {
              sourceId: transform.right,
              targetId: transform.id,
              port: "right",
            },
          ]
        : [
            {
              sourceId: transform.input,
              targetId: transform.id,
              port: "input",
            },
          ],
    ),
    ...blocks.flatMap((block): PatchConnection[] => {
      if (acceptsDataInput(block) && block.input)
        return [
          {
            sourceId: block.input,
            targetId: `block:${block.id}`,
            port: "input",
          },
        ];
      if (block.kind === "eventsTable" && block.filterSource)
        return [
          {
            sourceId: `block:${block.filterSource}`,
            targetId: `block:${block.id}`,
            port: "filters",
          },
        ];
      return [];
    }),
  ].filter((cable) => cable.sourceId !== "");
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <DropdownMenu
          items={Object.entries(REQUEST_CATALOG).map(([kind, entry]) => ({
            id: kind,
            type: "item" as const,
            title: entry.label,
            description: entry.description,
            onClick: () => onAddRequest(kind as ViewRequest["kind"]),
          }))}
        >
          {({ getTriggerProps }) => (
            <Button
              text="Add request"
              icon={PlusIcon}
              size="sm"
              variant="outline"
              {...getTriggerProps()}
            />
          )}
        </DropdownMenu>
        <DropdownMenu
          items={Object.entries(TRANSFORM_CATALOG).map(([kind, entry]) => ({
            id: kind,
            type: "item" as const,
            title: entry.label,
            description: entry.description,
            onClick: () => onAddTransform(kind as ViewTransform["kind"]),
          }))}
        >
          {({ getTriggerProps }) => (
            <Button
              text="Add transform"
              icon={PlusIcon}
              size="sm"
              variant="outline"
              {...getTriggerProps()}
            />
          )}
        </DropdownMenu>
      </div>
      <PatcherCanvas
        key={`${page.id}:${tab.id}`}
        nodes={modules}
        connections={cables}
        positions={page.patchLayout ?? {}}
        onPositionsChange={(patchLayout) =>
          onPageChange({ ...page, patchLayout })
        }
        connectionError={(connection) => connectionError(page, connection)}
        onConnect={(connection) => onPageChange(connectPatch(page, connection))}
        onDisconnect={(connection) =>
          onPageChange(disconnectPatch(page, connection))
        }
        onEdit={(id) =>
          onSelect(
            id.startsWith("block:")
              ? { type: "block", id: id.slice(6) }
              : { type: "node", id },
          )
        }
      />
    </div>
  );
}
