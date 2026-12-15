import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AgentMark } from "../../marks/AgentMark";
import { AGENT_COLORS, identityOfAgent } from "../../marks/agentMarks";
import { type AgentVizProps, type VizAgent, type VizCall } from "./agentViz";
import {
  FAN_OUT_CORNER,
  FAN_OUT_LABEL_GAP,
  FAN_OUT_PAD,
  FAN_OUT_TILE,
  type FanOutBand,
  type FanOutLayout,
  layoutFanOut,
} from "./fanOutLayout";

const TILE = FAN_OUT_TILE;
const MARK = 20;
const NAME_TEXT = "text-sm font-bold";
const COUNT_TEXT = "text-sm tabular-nums";

const BAND = {
  quiet: "stroke-border-contrast",
  lit: "stroke-foreground-tertiary",
};
const HEAD = {
  quiet: "fill-border-contrast",
  lit: "fill-foreground-tertiary",
};

function Bands({
  bands,
  tone,
}: {
  bands: FanOutBand[];
  tone: "quiet" | "lit";
}) {
  return (
    <>
      {bands.map((band) => (
        <g key={band.key}>
          <path
            d={band.d}
            strokeWidth={band.width}
            className={"fill-none " + BAND[tone]}
          />
          {band.head !== null && <path d={band.head} className={HEAD[tone]} />}
        </g>
      ))}
    </>
  );
}

/** From the project to each agent, then on to the agents they call. Band width carries volume. */
export function AgentFanOut({ agents, calls, highlight }: AgentVizProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const rulerRef = useRef<SVGTextElement>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(
    null,
  );
  const [fonts, setFonts] = useState(0);
  const [layout, setLayout] = useState<FanOutLayout | null>(null);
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
      layoutFanOut({
        agents: data.agents.map((agent) => ({
          ...agent,
          nameWidth: measure(agent.name, NAME_TEXT),
          countWidth: agent.count === "" ? 0 : measure(agent.count, COUNT_TEXT),
        })),
        calls: data.calls,
        width: size.width - 2 * FAN_OUT_PAD,
        height: size.height - 2 * FAN_OUT_PAD,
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
  const bands = layout?.bands ?? [];
  const touches = (band: FanOutBand) =>
    active !== null && (band.from === active || band.to === active);
  const dim = active !== null;
  const fromProject =
    active === null ||
    (layout?.nodes.some((node) => node.name === active && node.root) ?? false);

  const scale = layout?.scale ?? 1;
  const drawn = layout
    ? {
        width: layout.width * scale + 2 * FAN_OUT_PAD,
        height: layout.height * scale + 2 * FAN_OUT_PAD,
      }
    : { width: 0, height: 0 };
  const box = size ?? { width: 0, height: 0 };

  return (
    <div
      ref={hostRef}
      className="ph-no-capture relative h-120 overflow-hidden rounded-md border"
    >
      <div className="absolute inset-0 overflow-auto">
        <svg
          className="block"
          width={Math.max(box.width, Math.floor(drawn.width))}
          height={Math.max(box.height, Math.floor(drawn.height))}
          role="img"
          aria-label="The project, its agents and the calls between them"
        >
          <text ref={rulerRef} className="invisible" aria-hidden />
          {layout && (
            <g
              transform={
                "translate(" +
                FAN_OUT_PAD +
                " " +
                (FAN_OUT_PAD +
                  Math.max(0, Math.round((box.height - drawn.height) / 2))) +
                ") scale(" +
                scale +
                ")"
              }
            >
              {/* One group, so crossing bands do not add up. */}
              <g className={dim ? "opacity-40" : undefined}>
                <Bands
                  bands={bands.filter((band) => !touches(band))}
                  tone="quiet"
                />
              </g>
              <Bands bands={bands.filter(touches)} tone="lit" />
              {layout.project && (
                <rect
                  x={layout.project.x}
                  y={layout.project.y}
                  width={layout.project.width}
                  height={layout.project.height}
                  rx={2}
                  className={
                    "fill-foreground-tertiary" +
                    (fromProject ? "" : " opacity-40")
                  }
                />
              )}
              {layout.nodes.map((node) => {
                const faded = dim && !near.has(node.name);
                const identity = identityOfAgent(node.name);
                return (
                  <g
                    key={node.name}
                    onPointerEnter={() => setHover(node.name)}
                    onPointerLeave={() => setHover(null)}
                  >
                    {/* Pointer target; also keeps a band that passes behind off the label. */}
                    <rect
                      className="fill-background"
                      x={node.x}
                      y={node.y - TILE / 2}
                      width={node.width + 2}
                      height={TILE}
                      rx={FAN_OUT_CORNER}
                    />
                    <g
                      className={faded ? "opacity-40" : undefined}
                      style={{
                        color:
                          AGENT_COLORS[identity.color % AGENT_COLORS.length],
                      }}
                    >
                      <rect
                        className="fill-current/10 dark:fill-current/22"
                        x={node.x}
                        y={node.y - TILE / 2}
                        width={TILE}
                        height={TILE}
                        rx={FAN_OUT_CORNER}
                      />
                      <AgentMark
                        identity={identity}
                        size={MARK}
                        x={node.x + (TILE - MARK) / 2}
                        y={node.y - MARK / 2}
                      />
                    </g>
                    <text
                      x={node.x + TILE + FAN_OUT_LABEL_GAP}
                      y={node.y + 4.5}
                      className={COUNT_TEXT}
                    >
                      <tspan
                        className={
                          "font-bold " +
                          (faded
                            ? "fill-foreground-tertiary"
                            : "fill-foreground")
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
            </g>
          )}
        </svg>
      </div>
    </div>
  );
}
