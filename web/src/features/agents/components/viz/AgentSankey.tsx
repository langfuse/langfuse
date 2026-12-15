import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/router";
import { compactNumberFormatter } from "@/src/utils/numbers";
import { AgentMarkTile } from "../AgentMarkTile";
import { type AgentVizProps, type VizAgent, type VizCall } from "./agentViz";
import {
  SANKEY_BAR,
  SANKEY_LABEL_HEIGHT,
  SANKEY_NUMBER_HEIGHT,
  SANKEY_NUMBER_PAD,
  SANKEY_PAD,
  type SankeyLabel,
  type SankeyLayout,
  layoutSankey,
  mergeCalls,
} from "./sankeyLayout";

const NAME_TEXT = "text-sm font-bold";
const COUNT_TEXT = "text-sm tabular-nums";
const CALLS_TEXT = "text-xs font-bold tabular-nums";

// Every tone of the drawing. `rest`: nothing is pointed at; `lit`: on the pointed agent; `dim`: off it.
const RIBBON = {
  rest: "stroke-foreground/20 dark:stroke-foreground/25",
  lit: "stroke-foreground/45",
  dim: "stroke-foreground/8 dark:stroke-foreground/10",
};
const CALLS = {
  rest: "fill-foreground-secondary",
  lit: "fill-foreground font-bold",
  dim: "fill-foreground-tertiary",
};
const BAR = "fill-foreground-secondary";
// The project counts volume over the period, not calls: its bar and bands stay quieter than the ribbons.
const PROJECT_BAR = "fill-border-contrast";
const PROJECT_BAND = "stroke-muted";
const TRAY = "fill-muted";
const DIMMED = "opacity-40";

/** An agent's mark, name and count, linked to its page. */
function SankeyAgentLabel({
  label,
  count,
  href,
  onPoint,
}: {
  label: SankeyLabel;
  count: string;
  href: string;
  /** Called with true while the label has the keyboard focus. */
  onPoint: (pointed: boolean) => void;
}) {
  return (
    <foreignObject
      x={label.x}
      y={label.y}
      width={label.width + 4}
      height={SANKEY_LABEL_HEIGHT}
      className="overflow-visible"
    >
      <Link
        href={href}
        prefetch={false}
        onFocus={() => onPoint(true)}
        onBlur={() => onPoint(false)}
        className="focus-visible:ring-ring flex h-5 w-max items-center gap-2 rounded-sm text-sm whitespace-nowrap focus-visible:ring-2 focus-visible:outline-hidden"
      >
        <AgentMarkTile name={label.name} />
        <span className="flex items-baseline gap-1.5">
          <span className="text-foreground font-bold">{label.name}</span>
          {count !== "" && (
            <span className="text-muted-foreground tabular-nums">{count}</span>
          )}
        </span>
      </Link>
    </foreignObject>
  );
}

/** Who calls whom, left to right: a bar per agent, ribbons as wide as the calls between them. */
export function AgentSankey({
  agents,
  calls,
  highlight,
  hrefOf,
}: AgentVizProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const rulerRef = useRef<SVGTextElement>(null);
  const [width, setWidth] = useState<number | null>(null);
  const [fonts, setFonts] = useState(0);
  const [layout, setLayout] = useState<SankeyLayout | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  // `project=off` leaves out the project bar while the two are compared.
  const project = useRouter().query.project !== "off";

  // Parents rebuild these arrays on every render; lay out again only when the content changes.
  const signature = JSON.stringify({ agents, calls });
  const data = useMemo(() => {
    const parsed = JSON.parse(signature) as {
      agents: VizAgent[];
      calls: VizCall[];
    };
    return {
      agents: parsed.agents,
      calls: mergeCalls(parsed.agents, parsed.calls),
    };
  }, [signature]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) {
      return;
    }
    const observer = new ResizeObserver(() => {
      setWidth(host.clientWidth);
    });
    observer.observe(host);
    return () => observer.disconnect();
  }, []);

  // Labels are measured, so lay out again once the fonts are in.
  useEffect(() => {
    let live = true;
    document.fonts.ready.then(
      () => {
        if (live) {
          setFonts((count) => count + 1);
        }
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, []);

  useLayoutEffect(() => {
    const ruler = rulerRef.current;
    if (!ruler || width === null) {
      return;
    }
    const measure = (text: string, className: string) => {
      ruler.setAttribute("class", className);
      ruler.textContent = text;
      return Math.ceil(ruler.getComputedTextLength());
    };
    setLayout(
      layoutSankey({
        agents: data.agents.map((agent) => ({
          ...agent,
          nameWidth: measure(agent.name, NAME_TEXT),
          countWidth: agent.count === "" ? 0 : measure(agent.count, COUNT_TEXT),
        })),
        calls: data.calls.map((call) => ({
          ...call,
          labelWidth: measure(compactNumberFormatter(call.count), CALLS_TEXT),
        })),
        width: width - 2 * SANKEY_PAD,
        project,
      }),
    );
    ruler.setAttribute("class", "invisible");
    ruler.textContent = "";
  }, [data, width, fonts, project]);

  const known = new Set(data.agents.map((agent) => agent.name));
  const active =
    hover ?? (highlight !== null && known.has(highlight) ? highlight : null);
  const near = new Set<string>();
  if (active !== null) {
    near.add(active);
    for (const call of data.calls) {
      if (call.from === active) {
        near.add(call.to);
      }
      if (call.to === active) {
        near.add(call.from);
      }
    }
  }
  const counts = new Map(data.agents.map((agent) => [agent.name, agent.count]));
  const dim = active !== null;
  const touches = (ribbon: { from: string; to: string }) =>
    active !== null && (ribbon.from === active || ribbon.to === active);
  const toneOf = (ribbon: { from: string; to: string }) => {
    if (!dim) {
      return "rest";
    }
    return touches(ribbon) ? "lit" : "dim";
  };
  const ribbons = layout?.ribbons ?? [];
  const idle = new Set((layout?.idle ?? []).map((label) => label.name));
  // The band into the panel stays while one of its agents is pointed at.
  const fed = (to: string | null) =>
    active === null || (to === null ? idle.has(active) : to === active);
  const point = (name: string) => (pointed: boolean) =>
    setHover(pointed ? name : null);

  return (
    <div
      ref={hostRef}
      className="ph-no-capture flex min-h-120 items-center overflow-x-auto rounded-md border"
    >
      <svg
        className="block shrink-0"
        width={
          layout
            ? Math.max(width ?? 0, Math.ceil(layout.width) + 2 * SANKEY_PAD)
            : 0
        }
        height={layout ? Math.ceil(layout.height) + 2 * SANKEY_PAD : 0}
        role="group"
        aria-label="Agents and the calls between them"
      >
        <text ref={rulerRef} className="invisible" aria-hidden />
        {layout && (
          <g transform={"translate(" + SANKEY_PAD + " " + SANKEY_PAD + ")"}>
            {layout.tray && (
              <rect
                className={TRAY}
                x={layout.tray.x}
                y={layout.tray.y}
                width={layout.tray.width}
                height={layout.tray.height}
                rx={6}
              />
            )}
            {layout.bands.map((band) => (
              <path
                key={band.key}
                d={band.d}
                strokeWidth={band.width}
                className={
                  "fill-none " +
                  PROJECT_BAND +
                  (fed(band.to) ? "" : " " + DIMMED)
                }
              />
            ))}
            {layout.project && (
              <rect
                className={PROJECT_BAR}
                x={layout.project.x}
                y={layout.project.y}
                width={layout.project.width}
                height={layout.project.height}
                rx={2}
              />
            )}
            {/* Ribbons on the pointed agent are drawn last, on top of the others. */}
            {[
              ...ribbons.filter((ribbon) => !touches(ribbon)),
              ...ribbons.filter(touches),
            ].map((ribbon) => (
              <path
                key={ribbon.key}
                d={ribbon.d}
                strokeWidth={ribbon.width}
                className={"fill-none " + RIBBON[toneOf(ribbon)]}
              />
            ))}
            {ribbons.map((ribbon) => (
              <g key={ribbon.key} className="pointer-events-none">
                {!ribbon.number.inside && (
                  <rect
                    className="fill-background"
                    x={ribbon.number.x}
                    y={ribbon.number.y - SANKEY_NUMBER_HEIGHT / 2}
                    width={ribbon.number.width}
                    height={SANKEY_NUMBER_HEIGHT}
                    rx={4}
                  />
                )}
                <text
                  x={ribbon.number.x + SANKEY_NUMBER_PAD}
                  y={ribbon.number.y + 4.25}
                  className={"text-xs tabular-nums " + CALLS[toneOf(ribbon)]}
                >
                  {compactNumberFormatter(ribbon.count)}
                </text>
              </g>
            ))}
            {layout.nodes.map((node) => (
              <g
                key={node.name}
                className={dim && !near.has(node.name) ? DIMMED : undefined}
                onPointerEnter={() => setHover(node.name)}
                onPointerLeave={() => setHover(null)}
              >
                {/* Pointer target: the label, its bar and the gap between them. */}
                <rect
                  fill="none"
                  pointerEvents="all"
                  x={node.x}
                  y={node.y}
                  width={node.width}
                  height={node.barY - node.y}
                />
                <rect
                  className={BAR}
                  x={node.x}
                  y={node.barY}
                  width={SANKEY_BAR}
                  height={node.barHeight}
                  rx={2}
                />
                <SankeyAgentLabel
                  label={node}
                  count={counts.get(node.name) ?? ""}
                  href={hrefOf(node.name)}
                  onPoint={point(node.name)}
                />
              </g>
            ))}
            {layout.idle.map((label) => (
              <g
                key={label.name}
                className={dim && label.name !== active ? DIMMED : undefined}
                onPointerEnter={() => setHover(label.name)}
                onPointerLeave={() => setHover(null)}
              >
                <SankeyAgentLabel
                  label={label}
                  count={counts.get(label.name) ?? ""}
                  href={hrefOf(label.name)}
                  onPoint={point(label.name)}
                />
              </g>
            ))}
          </g>
        )}
      </svg>
    </div>
  );
}
