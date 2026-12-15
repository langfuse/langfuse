import Link from "next/link";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { compactNumberFormatter } from "@/src/utils/numbers";
import { AgentMarkTile } from "../AgentMarkTile";
import { type AgentVizProps, type VizAgent, type VizCall } from "./agentViz";
import { type Islands2Layout, layoutIslands2 } from "./islands2Layout";

/** Height of the box before the picture makes it grow, as `min-h-120`. */
const BOX = 480;
/** The picture follows the width of the box in steps, so a resize lays it out less often. */
const WIDTH_STEP = 16;
/** Layouts kept, so going back to a width or a data set does not lay out again. */
const KEPT = 8;
/** Half the side of a small `AgentMarkTile`, and its corner. */
const TILE = 10;
const CORNER = 4;
const NAME_TEXT = "text-sm font-bold";
const COUNT_TEXT = "text-sm tabular-nums";
const CALLS_TEXT = "text-xs tabular-nums";
/** Blur of the goo, and how far the shore reaches past the land. */
const GOO = 7;
const SHORE = 1.25;
const LAYERS = [
  { grow: SHORE, fill: "fill-border", stroke: "stroke-border" },
  { grow: 0, fill: "fill-muted", stroke: "stroke-muted" },
];

/**
 * Agents as land on a small map. A call is a land bridge with its count and an arrowhead on it,
 * so agents that work together form one island and agents without calls float alone.
 */
export function AgentIslands2({
  agents,
  calls,
  highlight,
  hrefOf,
}: AgentVizProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const rulerRef = useRef<SVGTextElement>(null);
  const keptRef = useRef(new Map<string, Islands2Layout>());
  const gooId = "agent-islands2-" + useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const [width, setWidth] = useState<number | null>(null);
  const [fonts, setFonts] = useState(0);
  const [layout, setLayout] = useState<Islands2Layout | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [tabbed, setTabbed] = useState<string | null>(null);

  // Parents rebuild these arrays on every render; lay out again only when the content changes.
  const signature = JSON.stringify({ agents, calls });
  const data = useMemo(
    () => JSON.parse(signature) as { agents: VizAgent[]; calls: VizCall[] },
    [signature],
  );

  useEffect(() => {
    const host = hostRef.current;
    if (!host) {
      return;
    }
    const observer = new ResizeObserver(() => {
      setWidth(Math.floor(host.clientWidth / WIDTH_STEP) * WIDTH_STEP);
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
    const kept = keptRef.current;
    const key = [signature, width, fonts].join("\n");
    let next = kept.get(key);
    if (!next) {
      const measure = (text: string, className: string) => {
        ruler.setAttribute("class", className);
        ruler.textContent = text;
        return Math.ceil(ruler.getComputedTextLength());
      };
      next = layoutIslands2({
        agents: data.agents.map((agent) => ({
          name: agent.name,
          traces: agent.traces,
          nameWidth: measure(agent.name, NAME_TEXT),
          countWidth: agent.count === "" ? 0 : measure(agent.count, COUNT_TEXT),
        })),
        calls: data.calls.map((call) => ({
          ...call,
          labelWidth: measure(compactNumberFormatter(call.count), CALLS_TEXT),
        })),
        width,
        height: BOX,
      });
      ruler.setAttribute("class", "invisible");
      ruler.textContent = "";
      const oldest = kept.keys().next();
      if (kept.size >= KEPT && !oldest.done) {
        kept.delete(oldest.value);
      }
      kept.set(key, next);
    }
    setLayout(next);
  }, [data, signature, width, fonts]);

  const known = new Set(data.agents.map((agent) => agent.name));
  const active =
    hover ??
    tabbed ??
    (highlight !== null && known.has(highlight) ? highlight : null);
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
  const callCounts = new Map(
    data.calls.map((call) => [call.from + "\n" + call.to, call.count]),
  );

  return (
    <div
      ref={hostRef}
      className="ph-no-capture min-h-120 overflow-x-auto rounded-md border select-none"
    >
      <svg
        className="mx-auto block"
        width={layout?.width ?? "100%"}
        height={layout?.height ?? BOX}
        role="group"
        aria-label="Agents and the calls between them"
      >
        <text ref={rulerRef} className="invisible" aria-hidden />
        {layout && (
          <>
            <defs>
              <filter
                id={gooId}
                filterUnits="userSpaceOnUse"
                x={0}
                y={0}
                width={layout.width}
                height={layout.height}
                colorInterpolationFilters="sRGB"
              >
                <feGaussianBlur stdDeviation={GOO} />
                <feColorMatrix values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 20 -8" />
              </filter>
            </defs>
            {/* The land twice: the lower, slightly larger copy shows as the shore. */}
            {LAYERS.map((layer) => (
              <g
                key={layer.fill}
                filter={"url(#" + gooId + ")"}
                className="pointer-events-none"
              >
                {layout.bridges.map((bridge) => (
                  <g key={bridge.from + "\n" + bridge.to}>
                    <path
                      d={bridge.d}
                      strokeWidth={bridge.width + 2 * layer.grow}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className={"fill-none " + layer.stroke}
                    />
                    <rect
                      x={bridge.swell.x - layer.grow}
                      y={bridge.swell.y - layer.grow}
                      width={bridge.swell.width + 2 * layer.grow}
                      height={bridge.swell.height + 2 * layer.grow}
                      rx={bridge.swell.height / 2 + layer.grow}
                      className={layer.fill}
                    />
                  </g>
                ))}
                {layout.nodes.map((node) => (
                  <circle
                    key={node.name}
                    cx={node.x}
                    cy={node.y}
                    r={node.r + layer.grow}
                    className={layer.fill}
                  />
                ))}
              </g>
            ))}
            {layout.bridges.map((bridge) => {
              const key = bridge.from + "\n" + bridge.to;
              const faded =
                active !== null &&
                bridge.from !== active &&
                bridge.to !== active;
              return (
                <g key={key} className="pointer-events-none">
                  <path
                    d={bridge.head}
                    className={
                      "fill-foreground-tertiary" + (faded ? " opacity-40" : "")
                    }
                  />
                  <text
                    x={bridge.number.x}
                    y={bridge.number.y + 4}
                    textAnchor="middle"
                    className={
                      CALLS_TEXT +
                      (faded
                        ? " fill-foreground-tertiary"
                        : " fill-foreground-secondary")
                    }
                  >
                    {compactNumberFormatter(callCounts.get(key) ?? 0)}
                  </text>
                </g>
              );
            })}
            {layout.nodes.map((node) => {
              const faded = active !== null && !near.has(node.name);
              const pointed = node.name === active;
              return (
                <Link
                  key={node.name}
                  href={hrefOf(node.name)}
                  prefetch={false}
                  aria-label={node.name}
                  className="outline-hidden"
                  onPointerEnter={() => setHover(node.name)}
                  onPointerLeave={() => setHover(null)}
                  onFocus={(event) => {
                    if (event.currentTarget.matches(":focus-visible")) {
                      setTabbed(node.name);
                    }
                  }}
                  onBlur={() => setTabbed(null)}
                >
                  <circle
                    fill="none"
                    pointerEvents="all"
                    cx={node.x}
                    cy={node.y}
                    r={node.r}
                  />
                  <rect
                    fill="none"
                    pointerEvents="all"
                    x={node.left - 4}
                    y={node.labelY - 12}
                    width={node.right - node.left + 8}
                    height={24}
                  />
                  {pointed && (
                    <rect
                      x={node.x - TILE - 4}
                      y={node.y - TILE - 4}
                      width={2 * TILE + 8}
                      height={2 * TILE + 8}
                      rx={CORNER + 2}
                      className="fill-primary-accent/18"
                    />
                  )}
                  <rect
                    className="fill-background"
                    x={node.x - TILE}
                    y={node.y - TILE}
                    width={2 * TILE}
                    height={2 * TILE}
                    rx={CORNER}
                  />
                  <g className={faded ? "opacity-40" : undefined}>
                    <foreignObject
                      x={node.x - TILE}
                      y={node.y - TILE}
                      width={2 * TILE}
                      height={2 * TILE}
                      className="pointer-events-none"
                    >
                      <AgentMarkTile name={node.name} />
                    </foreignObject>
                  </g>
                  {pointed && (
                    <rect
                      fill="none"
                      x={node.x - TILE}
                      y={node.y - TILE}
                      width={2 * TILE}
                      height={2 * TILE}
                      rx={CORNER}
                      strokeWidth={1.5}
                      className="stroke-primary-accent"
                    />
                  )}
                  {/* Sea-coloured outline: the label stays readable where land could not be kept away. */}
                  <text
                    aria-hidden
                    x={node.nameX}
                    y={node.labelY + 4.5}
                    strokeWidth={4}
                    strokeLinejoin="round"
                    className={
                      COUNT_TEXT + " fill-background stroke-background"
                    }
                  >
                    <tspan className="font-bold">{node.name}</tspan>
                    <tspan x={node.countX}>{counts.get(node.name) ?? ""}</tspan>
                  </text>
                  <text
                    x={node.nameX}
                    y={node.labelY + 4.5}
                    className={COUNT_TEXT}
                  >
                    <tspan
                      className={
                        "font-bold " +
                        (faded ? "fill-foreground-tertiary" : "fill-foreground")
                      }
                    >
                      {node.name}
                    </tspan>
                    <tspan
                      x={node.countX}
                      className={
                        faded
                          ? "fill-foreground-tertiary"
                          : "fill-muted-foreground"
                      }
                    >
                      {counts.get(node.name) ?? ""}
                    </tspan>
                  </text>
                </Link>
              );
            })}
          </>
        )}
      </svg>
    </div>
  );
}
