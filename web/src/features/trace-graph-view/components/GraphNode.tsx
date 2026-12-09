import React from "react";
import { AgentRunMarker } from "@/src/features/traces/components/AgentRunMarker";

import { renderFilterIcon } from "@/src/components/ItemBadge";
import { cn } from "@/src/utils/tailwind";
import { truncateLabel } from "../layout/measureNode";
import {
  LANGFUSE_START_NODE_NAME,
  LANGFUSE_END_NODE_NAME,
  LANGGRAPH_START_NODE_NAME,
  LANGGRAPH_END_NODE_NAME,
} from "../types";

/**
 * Per-type border accent, matching `ItemBadge`'s icon palette exactly (same
 * shade, same theme-aware muted-* vars) so a node's border, its icon, and the
 * type's badge in the tree/timeline all read as one color across light/dark.
 */
const TYPE_BORDER_CLASS: Record<string, string> = {
  AGENT: "border-observation-agent-line",
  TOOL: "border-observation-tool-line",
  GENERATION: "border-observation-generation-line",
  SPAN: "border-observation-span-line",
  CHAIN: "border-observation-chain-line",
  RETRIEVER: "border-observation-retriever-line",
  EVALUATOR: "border-observation-evaluator-line",
  EVENT: "border-observation-event-line",
  EMBEDDING: "border-observation-embedding-line",
  GUARDRAIL: "border-observation-guardrail-line",
};
const DEFAULT_BORDER_CLASS = "border-observation-span-line";

/**
 * How far a search miss drops — the same value the timeline dims its rows by,
 * so the two views answer one query with one visual language.
 */
export const SEARCH_DIM_OPACITY = "opacity-30";

const isStartNode = (id: string) =>
  id === LANGFUSE_START_NODE_NAME || id === LANGGRAPH_START_NODE_NAME;
const isEndNode = (id: string) =>
  id === LANGFUSE_END_NODE_NAME || id === LANGGRAPH_END_NODE_NAME;

export type GraphNodeProps = {
  agentRun?: boolean;
  id: string;
  label: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Suffix appended after the label, e.g. " (2/3)" for observation cycling. */
  counter?: string;
  selected?: boolean;
  /**
   * None of this node's observations answer the active search. It fades rather
   * than disappearing: the shape of the run is the reason to look at a graph,
   * and a hit means little without the nodes it sits between. Still clickable
   * and still keyboard-focusable — searching does not make the graph read-only.
   */
  dimmed?: boolean;
  /** Hide the text label (when zoomed out) — keeps the box, shows only the icon. */
  compact?: boolean;
  onSelect?: (id: string) => void;
  onHover?: (id: string | null) => void;
};

function GraphNodeComponent({
  agentRun,
  id,
  label,
  type,
  x,
  y,
  width,
  height,
  counter,
  selected,
  dimmed,
  compact,
  onSelect,
  onHover,
}: GraphNodeProps) {
  const display = truncateLabel(label);
  const style: React.CSSProperties = { left: x, top: y, width, height };

  const shared = cn(
    "absolute flex select-none items-center justify-center gap-1.5 overflow-hidden rounded-md px-2 text-xs font-bold transition-[box-shadow]",
    onSelect && [
      "cursor-pointer hover:ring-2 hover:ring-ring/40",
      "focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none",
    ],
    selected && "ring-ring ring-2 ring-offset-1",
    // A search miss. Last, so it fades whatever the node ended up wearing —
    // and it is the misses that dim rather than the hits that recolour,
    // because border hue here means observation type and nothing else.
    dimmed && SEARCH_DIM_OPACITY,
  );

  // Real-HTML accessibility (the win over the old canvas renderer): selectable
  // nodes are keyboard-focusable buttons announced with their type + label.
  const handlers = onSelect
    ? {
        role: "button" as const,
        tabIndex: 0,
        "aria-label": `${agentRun ? "Agent run · " : ""}${type} ${label}${counter ?? ""}`,
        "aria-pressed": !!selected,
        onClick: (event: React.MouseEvent) => {
          event.stopPropagation(); // don't trigger the canvas background deselect
          onSelect(id);
        },
        onKeyDown: (event: React.KeyboardEvent) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            event.stopPropagation();
            onSelect(id);
          }
        },
        onMouseEnter: onHover ? () => onHover(id) : undefined,
        onMouseLeave: onHover ? () => onHover(null) : undefined,
      }
    : {
        onMouseEnter: onHover ? () => onHover(id) : undefined,
        onMouseLeave: onHover ? () => onHover(null) : undefined,
      };

  // Tooltip only when the label is hidden (compact) — otherwise the label
  // span's own title covers truncation (both estimator and CSS ellipsis).
  const containerTitle = compact ? label : undefined;

  if (isStartNode(id) || isEndNode(id)) {
    const isStart = isStartNode(id);
    return (
      <div
        style={style}
        title={containerTitle}
        className={cn(
          shared,
          "border-2 text-white",
          isStart
            ? "border-green-700 bg-green-600"
            : "border-red-700 bg-red-600",
        )}
        {...handlers}
      >
        {!compact && (
          <span className="min-w-0 truncate" title={label}>
            {display}
          </span>
        )}
      </div>
    );
  }

  return (
    <div
      style={style}
      title={containerTitle}
      className={cn(
        shared,
        "bg-background text-foreground border-2",
        TYPE_BORDER_CLASS[type] ?? DEFAULT_BORDER_CLASS,
      )}
      {...handlers}
    >
      {renderFilterIcon(type)}
      {agentRun && <AgentRunMarker />}
      {!compact && (
        <>
          <span className="min-w-0 truncate" title={label}>
            {display}
          </span>
          {counter && (
            <span className="text-muted-foreground shrink-0 tabular-nums">
              {counter}
            </span>
          )}
        </>
      )}
    </div>
  );
}

export const GraphNode = React.memo(GraphNodeComponent);
