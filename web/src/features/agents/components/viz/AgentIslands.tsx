import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AgentMark } from "../../marks/AgentMark";
import { AGENT_COLORS, identityOfAgent } from "../../marks/agentMarks";
import { type AgentVizProps, type VizAgent, type VizCall } from "./agentViz";
import { type IslandsLayout, layoutIslands } from "./islandsLayout";

/** Half the side of an agent tile. */
const TILE = 12;
const CORNER = 4;
const MARK = 20;
const NAME_TEXT = "text-sm font-bold";
const COUNT_TEXT = "text-sm tabular-nums";
/** Blur of the goo, and how far the shore reaches past the land. */
const GOO = 7;
const SHORE = 1.25;
const LAYERS = [
  { grow: SHORE, fill: "fill-border", stroke: "stroke-border" },
  { grow: 0, fill: "fill-muted", stroke: "stroke-muted" },
];

/** Agents that work together melt into one landmass. Agents without calls float alone. */
export function AgentIslands({ agents, calls, highlight }: AgentVizProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const rulerRef = useRef<SVGTextElement>(null);
  const gooId = "agent-islands-" + useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const [size, setSize] = useState<{ width: number; height: number } | null>(
    null,
  );
  const [fonts, setFonts] = useState(0);
  const [layout, setLayout] = useState<IslandsLayout | null>(null);
  const [hover, setHover] = useState<string | null>(null);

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
      setSize({ width: host.clientWidth, height: host.clientHeight });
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
    if (!ruler || !size) {
      return;
    }
    const measure = (text: string, className: string) => {
      ruler.setAttribute("class", className);
      ruler.textContent = text;
      return Math.ceil(ruler.getComputedTextLength());
    };
    setLayout(
      layoutIslands({
        agents: data.agents.map((agent) => ({
          name: agent.name,
          traces: agent.traces,
          nameWidth: measure(agent.name, NAME_TEXT),
          countWidth: agent.count === "" ? 0 : measure(agent.count, COUNT_TEXT),
        })),
        calls: data.calls,
        width: size.width,
        height: size.height,
      }),
    );
    ruler.setAttribute("class", "invisible");
    ruler.textContent = "";
  }, [data, size, fonts]);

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

  return (
    <div
      ref={hostRef}
      className="ph-no-capture h-120 overflow-auto rounded-md border select-none"
    >
      <svg
        className="block"
        width={layout?.width ?? "100%"}
        height={layout?.height ?? "100%"}
        role="img"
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
                  <path
                    key={bridge.from + "\n" + bridge.to}
                    d={bridge.d}
                    strokeWidth={bridge.width + 2 * layer.grow}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className={"fill-none " + layer.stroke}
                  />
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
            {layout.nodes.map((node) => {
              const faded = active !== null && !near.has(node.name);
              const identity = identityOfAgent(node.name);
              return (
                <g
                  key={node.name}
                  onPointerEnter={() => setHover(node.name)}
                  onPointerLeave={() => setHover(null)}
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
                    x={node.x}
                    y={node.y - TILE - 2}
                    width={node.right - node.x}
                    height={2 * TILE + 4}
                  />
                  <rect
                    className="fill-background"
                    x={node.x - TILE}
                    y={node.y - TILE}
                    width={2 * TILE}
                    height={2 * TILE}
                    rx={CORNER}
                  />
                  <g
                    className={faded ? "opacity-40" : undefined}
                    style={{
                      color: AGENT_COLORS[identity.color % AGENT_COLORS.length],
                    }}
                  >
                    <rect
                      className="fill-current/10 dark:fill-current/22"
                      x={node.x - TILE}
                      y={node.y - TILE}
                      width={2 * TILE}
                      height={2 * TILE}
                      rx={CORNER}
                    />
                    <AgentMark
                      identity={identity}
                      size={MARK}
                      x={node.x - MARK / 2}
                      y={node.y - MARK / 2}
                    />
                  </g>
                  <text x={node.labelX} y={node.y + 4.5} className={COUNT_TEXT}>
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
                </g>
              );
            })}
          </>
        )}
      </svg>
    </div>
  );
}
