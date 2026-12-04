import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { PencilIcon, PlusIcon } from "@langfuse/icons";
import { cn } from "@/src/utils/tailwind";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { DropdownMenu } from "@/src/components/design-system/DropdownMenu/DropdownMenu";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import {
  type ViewBlock,
  type ViewRequest,
  type ViewTransform,
} from "@/src/features/views/definition/schema";
import {
  BLOCK_CATALOG,
  REQUEST_CATALOG,
  TRANSFORM_CATALOG,
} from "@/src/features/views/catalog";
import { type DataNodeState } from "@/src/features/views/data/useViewData";
import { useViewRuntime } from "@/src/features/views/runtime";

export type MapSelection =
  | { type: "node"; id: string }
  | { type: "block"; id: string }
  | null;

const LANES = {
  request: { title: "API requests", badge: "Request", color: "blue" },
  transform: { title: "Transforms", badge: "Transform", color: "amber" },
  widget: { title: "Widgets", badge: "Widget", color: "green" },
} as const;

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

function MapCard({
  id,
  lane,
  title,
  kind,
  detail,
  status,
  error,
  selected,
  onSelect,
}: {
  id: string;
  lane: keyof typeof LANES;
  title: string;
  kind: string;
  detail?: string;
  status: string;
  error?: boolean;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      data-map-id={id}
      aria-label={`Edit ${lane === "widget" ? "widget" : lane}: ${title}`}
      onClick={onSelect}
      className={cn(
        "bg-background hover:bg-muted/50 focus-visible:ring-ring relative flex w-full min-w-0 flex-col gap-1.5 rounded-lg border p-3 text-left shadow-xs transition-colors focus-visible:ring-2 focus-visible:outline-none",
        selected && "ring-primary ring-2",
      )}
    >
      <div className="flex min-w-0 items-center gap-2">
        <Badge text={LANES[lane].badge} color={LANES[lane].color} size="sm" />
        <span className="text-muted-foreground truncate text-xs" title={kind}>
          {kind}
        </span>
      </div>
      <span className="truncate text-sm font-bold" title={title}>
        {title}
      </span>
      {detail ? (
        <span
          className="text-muted-foreground truncate font-mono text-xs"
          title={detail}
        >
          {detail}
        </span>
      ) : null}
      <span
        className={cn(
          "truncate text-xs",
          error ? "text-destructive" : "text-muted-foreground",
        )}
        title={status}
      >
        {status}
      </span>
      <span className="text-foreground-secondary flex items-center gap-1 text-xs">
        <PencilIcon size="sm" color="tertiary" aria-hidden />
        Edit {lane === "widget" ? "widget" : lane}
      </span>
    </button>
  );
}

function Lane({
  lane,
  action,
  children,
}: {
  lane: keyof typeof LANES;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      className="flex min-w-0 flex-col gap-2"
      aria-label={LANES[lane].title}
    >
      <div className="flex h-8 items-center justify-between gap-2">
        <h3 className="text-sm font-bold">{LANES[lane].title}</h3>
        {action}
      </div>
      <div className="flex flex-col gap-3">{children}</div>
    </section>
  );
}

function widgetSummary(
  block: ViewBlock,
  nodes: Map<string, DataNodeState>,
): { detail: string; status: string; error: boolean } {
  if ("input" in block) {
    const input = nodes.get(block.input);
    return {
      detail: input
        ? `Source: ${input.label}`
        : "Choose a data source to connect",
      status: statusText(input),
      error: input?.status === "error",
    };
  }
  if (block.kind === "eventsTable")
    return {
      detail: "Built-in observation data",
      status: "Product table",
      error: false,
    };
  if (block.kind === "trace")
    return {
      detail: `Trace: ${block.traceId}`,
      status: "Product trace view",
      error: false,
    };
  return { detail: "No data source needed", status: "Ready", error: false };
}

function inputsOf(transform: ViewTransform) {
  return transform.kind === "join"
    ? [transform.left, transform.right]
    : [transform.input];
}

function requestDetail(request: ViewRequest) {
  if (request.kind === "metrics") {
    const metrics = request.metrics.map((metric) => metric.as).join(", ");
    const groups =
      request.dimensions.length > 0
        ? ` by ${request.dimensions.join(", ")}`
        : "";
    return `${request.view} · ${metrics}${groups}`;
  }
  if (request.kind === "observations") return `limit ${request.limit}`;
  return `trace ${request.traceId}`;
}

/** Requests on the left, transforms in the middle, widgets on the right. */
export function DataMap({
  tabId,
  selection,
  onSelect,
  onAddRequest,
  onAddTransform,
}: {
  tabId: string;
  selection: MapSelection;
  onSelect: (selection: MapSelection) => void;
  onAddRequest: (kind: ViewRequest["kind"]) => void;
  onAddTransform: (kind: ViewTransform["kind"]) => void;
}) {
  const { page, nodes } = useViewRuntime();
  const tab =
    page.tabs.find((candidate) => candidate.id === tabId) ?? page.tabs[0]!;
  const container = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const [resizeTick, setResizeTick] = useState(0);

  const edges: { from: string; to: string }[] = [
    ...page.transforms.flatMap((transform) =>
      inputsOf(transform).map((input) => ({ from: input, to: transform.id })),
    ),
    ...tab.blocks.flatMap((block) =>
      "input" in block ? [{ from: block.input, to: `block:${block.id}` }] : [],
    ),
  ];
  const edgeKey = edges.map((edge) => `${edge.from}>${edge.to}`).join("|");

  useLayoutEffect(() => {
    const root = container.current;
    if (!root) return;
    const observer = new ResizeObserver(() =>
      setResizeTick((tick) => tick + 1),
    );
    observer.observe(root);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const root = container.current;
    const lines = svg.current;
    if (!root || !lines) return;
    const origin = root.getBoundingClientRect();
    const rectOf = (id: string) =>
      root
        .querySelector(`[data-map-id="${CSS.escape(id)}"]`)
        ?.getBoundingClientRect();
    for (const path of Array.from(lines.querySelectorAll("path"))) {
      const from = rectOf(path.dataset.from ?? "");
      const to = rectOf(path.dataset.to ?? "");
      if (!from || !to) {
        path.setAttribute("d", "");
        continue;
      }
      const x1 = from.right - origin.left;
      const y1 = from.top + from.height / 2 - origin.top;
      const x2 = to.left - origin.left;
      const y2 = to.top + to.height / 2 - origin.top;
      const bend = Math.max(24, (x2 - x1) / 2);
      path.setAttribute(
        "d",
        `M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`,
      );
    }
  }, [edgeKey, resizeTick, nodes]);

  const isSelected = (type: "node" | "block", id: string) =>
    selection?.type === type && selection.id === id;

  return (
    <div ref={container} className="relative">
      <svg
        ref={svg}
        className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
        aria-hidden="true"
      >
        {edges.map((edge) => (
          <path
            key={`${edge.from}>${edge.to}`}
            data-from={edge.from}
            data-to={edge.to}
            fill="none"
            stroke="hsl(var(--border))"
            strokeWidth={1.5}
          />
        ))}
      </svg>
      <div className="relative grid grid-cols-3 gap-x-16 gap-y-3">
        <Lane
          lane="request"
          action={
            <DropdownMenu
              items={Object.entries(REQUEST_CATALOG).map(([kind, entry]) => ({
                id: kind,
                type: "item" as const,
                title: entry.label,
                description: entry.procedure,
                onClick: () => onAddRequest(kind as ViewRequest["kind"]),
              }))}
            >
              {({ getTriggerProps }) => (
                <IconButton
                  label="Add request"
                  icon={PlusIcon}
                  size="md"
                  {...getTriggerProps()}
                />
              )}
            </DropdownMenu>
          }
        >
          {page.requests.map((request) => {
            const node = nodes.get(request.id);
            return (
              <MapCard
                key={request.id}
                id={request.id}
                lane="request"
                title={request.label}
                kind={REQUEST_CATALOG[request.kind].procedure}
                detail={requestDetail(request)}
                status={statusText(node)}
                error={node?.status === "error"}
                selected={isSelected("node", request.id)}
                onSelect={() => onSelect({ type: "node", id: request.id })}
              />
            );
          })}
          {page.requests.length === 0 ? (
            <p className="text-muted-foreground text-sm">No requests yet.</p>
          ) : null}
        </Lane>
        <Lane
          lane="transform"
          action={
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
                <IconButton
                  label="Add transform"
                  icon={PlusIcon}
                  size="md"
                  disabled={page.requests.length === 0}
                  {...getTriggerProps()}
                />
              )}
            </DropdownMenu>
          }
        >
          {page.transforms.map((transform) => {
            const node = nodes.get(transform.id);
            return (
              <MapCard
                key={transform.id}
                id={transform.id}
                lane="transform"
                title={transform.label}
                kind={TRANSFORM_CATALOG[transform.kind].label}
                detail={`From: ${inputsOf(transform)
                  .map((id) => nodes.get(id)?.label ?? id)
                  .join(", ")}`}
                status={statusText(node)}
                error={node?.status === "error"}
                selected={isSelected("node", transform.id)}
                onSelect={() => onSelect({ type: "node", id: transform.id })}
              />
            );
          })}
          {page.transforms.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              Requests feed widgets directly.
            </p>
          ) : null}
        </Lane>
        <Lane lane="widget">
          {tab.blocks.map((block) => {
            const summary = widgetSummary(block, nodes);
            return (
              <MapCard
                key={block.id}
                id={`block:${block.id}`}
                lane="widget"
                title={block.title || BLOCK_CATALOG[block.kind].label}
                kind={BLOCK_CATALOG[block.kind].label}
                detail={summary.detail}
                status={summary.status}
                error={summary.error}
                selected={isSelected("block", block.id)}
                onSelect={() => onSelect({ type: "block", id: block.id })}
              />
            );
          })}
        </Lane>
      </div>
    </div>
  );
}
