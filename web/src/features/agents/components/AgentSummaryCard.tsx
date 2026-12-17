import { useState } from "react";
import Link from "next/link";
import { formatDistanceToNow } from "date-fns";
import { type AbsoluteTimeRange } from "@langfuse/shared";
import { chartFillColors } from "@/src/components/design-system/charts/constants.pure";
import { useCanViewTopics } from "@/src/features/topics/topicsAccess";
import { formatNumber } from "@/src/fns/formatting/formatNumber.pure";
import { formatUsd } from "@/src/fns/formatting/formatUsd.pure";
import { type useAgentDashboard } from "../hooks/useAgentDashboard";
import { useAgentLastRun } from "../hooks/useAgentLastRun";
import { AgentAvatar } from "./AgentAvatar";
import { AgentMarkTile } from "./AgentMarkTile";
import { AgentPanel } from "./AgentPanel";
import { AgentTopicsSetup } from "./AgentTopicsSetup";

const share = new Intl.NumberFormat("en-US", {
  style: "percent",
  maximumFractionDigits: 0,
});
/** A share too small to round to 1% still shows as some. */
const shareText = (value: number) =>
  value > 0 && value < 0.005 ? "<1%" : share.format(value);
const colorOf = (index: number) =>
  chartFillColors[index % chartFillColors.length];

const BLOCK = "bg-muted-foreground/15 rounded-xs";
const BLOCK_STRONG = "bg-muted-foreground/30 rounded-xs";

/** A topic map in miniature: blocks sized like its areas. */
function TopicsGlyph() {
  return (
    <span aria-hidden className="flex h-10 shrink-0 gap-0.5">
      <span className={BLOCK_STRONG + " w-7"} />
      <span className="flex w-10 flex-col gap-0.5">
        <span className="flex flex-1 gap-0.5">
          <span className={BLOCK + " flex-1"} />
          <span className={BLOCK_STRONG + " w-3.5"} />
        </span>
        <span className="flex flex-1 gap-0.5">
          <span className={BLOCK_STRONG + " w-3.5"} />
          <span className={BLOCK + " flex-1"} />
        </span>
      </span>
    </span>
  );
}

const TOPICS_BOX =
  "hover:bg-muted/50 focus-visible:ring-foreground/40 flex items-center gap-3 rounded-md border border-dashed p-4 focus-visible:ring-2 focus-visible:outline-hidden";

const SECTION = "flex flex-col gap-3 border-t px-4 pt-4 ";

export type AgentCardPick = { model: string | null; tool: string | null };
const ROW_BUTTON =
  "focus-visible:ring-foreground/40 w-full cursor-pointer rounded-xs text-left focus-visible:ring-2 focus-visible:outline-hidden";

/** Who the agent is and what it runs on: last run, cost by model, tools, topics. */
export function AgentSummaryCard({
  projectId,
  name,
  range,
  mark,
  cost,
  tools,
  picked,
  onPick,
}: {
  projectId: string;
  name: string;
  range: AbsoluteTimeRange;
  /** The agent's picture: its avatar, its mark, or none. */
  mark: "avatar" | "mark" | null;
  cost: ReturnType<typeof useAgentDashboard>["cost"];
  tools: ReturnType<typeof useAgentDashboard>["tools"];
  /** The model and tool the rows are narrowed to. */
  picked: AgentCardPick;
  /** A click on a model or tool: narrow the rows to it, or lift that again. */
  onPick: (kind: keyof AgentCardPick, value: string) => void;
}) {
  /** The model under the pointer, in the bar or the list; the others dim. Without one, the picked model stands out. */
  const [hovered, setHovered] = useState<string | null>(null);
  const shown = hovered ?? picked.model;
  const dimmed = (model: string) => shown !== null && shown !== model;
  const lastRun = useAgentLastRun(projectId, name, range);
  const canViewTopics = useCanViewTopics(projectId);
  const priced = cost.total !== null && cost.total > 0;
  const mostCalls = Math.max(1, ...tools.data.map((tool) => tool.metric));
  const toolsNote =
    tools.content && "message" in tools.content ? tools.content.message : null;
  return (
    <AgentPanel fill pane>
      <div className="flex flex-col items-center gap-3 px-4 pt-6 pb-4 text-center">
        {mark === "avatar" && <AgentAvatar name={name} size={56} />}
        {mark === "mark" && <AgentMarkTile name={name} size="xl" kind="mark" />}
        <div className="flex flex-col gap-0.5">
          <h2 className="text-xl font-bold text-balance break-words">{name}</h2>
          {lastRun && (
            <span
              className="text-muted-foreground text-sm"
              title={lastRun.toLocaleString()}
            >
              Last run {formatDistanceToNow(lastRun, { addSuffix: true })}
            </span>
          )}
        </div>
      </div>
      <section className={SECTION + "pb-6"}>
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="text-sm font-bold">Cost by model</h3>
          <span
            className="text-muted-foreground font-mono text-xs tabular-nums"
            aria-busy={cost.busy}
            title={
              cost.total === null
                ? undefined
                : "Model calls with a recorded cost"
            }
          >
            {cost.total === null
              ? "—"
              : formatNumber(cost.recordedModelCalls, { notation: "compact" }) +
                (cost.recordedModelCalls === 1 ? " call · " : " calls · ") +
                formatUsd(cost.total, { style: "adaptive" })}
          </span>
        </div>
        <p className="text-muted-foreground text-xs">
          Recorded costs for named model calls and calls beneath a named agent,
          directly or through one step.
        </p>
        {priced && (
          <span
            aria-hidden
            className="flex gap-0.5"
            onMouseLeave={() => setHovered(null)}
          >
            {cost.models.map((model, index) => (
              <span
                key={model.name}
                className={
                  "-my-1 min-w-1 cursor-pointer py-1 " +
                  (dimmed(model.name) ? "opacity-30" : "")
                }
                style={{ flexGrow: (model.cost / (cost.total ?? 1)) * 100 }}
                onMouseEnter={() => setHovered(model.name)}
                onClick={
                  model.name ? () => onPick("model", model.name) : undefined
                }
              >
                <span
                  className="block h-2 rounded-xs"
                  style={{ backgroundColor: colorOf(index) }}
                />
              </span>
            ))}
          </span>
        )}
        {cost.total !== null && (
          <ul
            className="flex flex-col gap-1.5"
            onMouseLeave={() => setHovered(null)}
          >
            {cost.models.map((model, index) => (
              <li
                key={model.name}
                className={dimmed(model.name) ? "opacity-30" : ""}
                onMouseEnter={() => setHovered(model.name)}
              >
                <button
                  type="button"
                  disabled={!model.name}
                  aria-pressed={picked.model === model.name}
                  onClick={() => onPick("model", model.name)}
                  className={ROW_BUTTON + " flex items-center gap-2 text-sm"}
                >
                  <span
                    aria-hidden
                    className="size-2 shrink-0 rounded-xs"
                    style={{ backgroundColor: colorOf(index) }}
                  />
                  <span className="min-w-0 flex-1 break-words">
                    {model.name || "Unknown"}
                  </span>
                  <span className="text-muted-foreground font-mono text-xs tabular-nums">
                    {priced
                      ? shareText(model.cost / (cost.total ?? 1))
                      : formatUsd(model.cost, { style: "adaptive" })}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {cost.total === null && cost.content && "message" in cost.content && (
          <p className="text-muted-foreground text-sm">
            {cost.content.message}
          </p>
        )}
      </section>
      <section className={SECTION + "pb-7"}>
        <h3 className="text-sm font-bold">Tools</h3>
        {toolsNote ? (
          <p className="text-muted-foreground text-sm">{toolsNote}</p>
        ) : (
          <ul className="flex max-h-64 flex-col gap-2.5 overflow-y-auto">
            {tools.data.map((tool) => (
              <li
                key={tool.dimension}
                className={
                  picked.tool !== null && picked.tool !== tool.dimension
                    ? "opacity-30"
                    : ""
                }
              >
                <button
                  type="button"
                  disabled={!tool.dimension}
                  aria-pressed={picked.tool === tool.dimension}
                  onClick={() => onPick("tool", tool.dimension)}
                  className={ROW_BUTTON + " flex flex-col gap-1"}
                >
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="min-w-0 text-sm break-all">
                      {tool.dimension || "Unnamed"}
                    </span>
                    <span className="text-muted-foreground font-mono text-xs tabular-nums">
                      {tool.metric.toLocaleString("en-US")}
                    </span>
                  </span>
                  <span
                    aria-hidden
                    className="bg-muted flex h-1.5 overflow-hidden rounded-xs"
                  >
                    <span
                      className="rounded-xs"
                      style={{
                        width: (tool.metric / mostCalls) * 100 + "%",
                        backgroundColor: colorOf(0),
                      }}
                    />
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className={SECTION + "pb-6"}>
        <h3 className="text-sm font-bold">Topics</h3>
        {canViewTopics ? (
          <AgentTopicsSetup projectId={projectId}>
            {(openSetup) => (
              <button
                type="button"
                onClick={openSetup}
                className={TOPICS_BOX + " w-full cursor-pointer text-left"}
              >
                <TopicsGlyph />
                <span className="flex min-w-0 flex-col text-sm">
                  <span className="font-bold">Set up topics</span>
                  <span className="text-muted-foreground">
                    Cluster traces into patterns
                  </span>
                </span>
              </button>
            )}
          </AgentTopicsSetup>
        ) : (
          <Link
            href={"/project/" + projectId + "/topics"}
            className={TOPICS_BOX}
          >
            <TopicsGlyph />
            <span className="flex min-w-0 flex-col text-sm">
              <span className="font-bold">Set up topics</span>
              <span className="text-muted-foreground">
                Cluster traces into patterns
              </span>
            </span>
          </Link>
        )}
      </section>
    </AgentPanel>
  );
}
