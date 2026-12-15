import {
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useRouter } from "next/router";
import { Maximize, Minus, Plus } from "@langfuse/icons";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { compactNumberFormatter } from "@/src/utils/numbers";
import {
  AGENT_MAP_CORNER,
  AGENT_MAP_LABEL_GAP,
  AGENT_MAP_PAD,
  AGENT_MAP_PATCH_HEIGHT,
  AGENT_MAP_RADIUS,
  type AgentMapLayout,
  layoutAgentMap,
} from "../lib/agentMapLayout";
import { AgentMark } from "../marks/AgentMark";
import { AGENT_COLORS, identityOfAgent } from "../marks/agentMarks";

const R = AGENT_MAP_RADIUS;
const MARK = 20;
const MIN_ZOOM = 0.5;
const MAX_ZOOM = 2;
const NAME_TEXT = "text-sm font-bold";
const COUNT_TEXT = "text-sm tabular-nums";
const CALLS_TEXT = "text-xs font-bold tabular-nums";

type View = { k: number; x: number; y: number };
type MapAgent = { name: string; count: string };
type MapCall = { from: string; to: string; count: number };

const STROKE = {
  faded: "stroke-border-contrast",
  plain: "stroke-foreground-tertiary",
};
const FILL = {
  faded: "fill-border-contrast",
  plain: "fill-foreground-tertiary",
};
const CALLS = {
  faded: "fill-foreground-tertiary",
  plain: "fill-foreground-secondary",
};

// Looks of the selected agent and its calls while they are reviewed: `select=plain`, `select=line`.
const LOOKS = {
  /** Accent ring and halo on the tile, accent arrows on accent bands. */
  accent: {
    line: "stroke-primary-accent",
    head: "fill-primary-accent",
    calls: "fill-primary-accent font-bold",
    band: "stroke-primary-accent",
    bands: "opacity-24",
    halo: true,
  },
  /** No accent: a ring in the agent's own colour, dark arrows on grey bands. */
  plain: {
    line: "stroke-foreground",
    head: "fill-foreground",
    calls: "fill-foreground font-bold",
    band: "stroke-border-contrast",
    bands: undefined,
    halo: false,
  },
  /** Accent on the arrows only. */
  line: {
    line: "stroke-primary-accent",
    head: "fill-primary-accent",
    calls: "fill-primary-accent font-bold",
    band: "stroke-border-contrast",
    bands: undefined,
    halo: false,
  },
};

/** A tile with its mark for each agent, arrows from each caller to the agents it calls. Hover or click an agent to see its calls. */
export function AgentMapCanvas({
  agents,
  calls,
  highlight,
  panel,
}: {
  /** Display order, busiest first. `count` is the formatted trace count, empty when unknown. */
  agents: MapAgent[];
  calls: MapCall[];
  /** An agent pointed at elsewhere on the page. */
  highlight: string | null;
  /** Agents without calls sit on a filled panel. */
  panel: boolean;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const rulerRef = useRef<SVGTextElement>(null);
  const drag = useRef({
    active: false,
    moved: false,
    px: 0,
    py: 0,
    x: 0,
    y: 0,
  });
  const [size, setSize] = useState<{ width: number; height: number } | null>(
    null,
  );
  const [fonts, setFonts] = useState(0);
  const [layout, setLayout] = useState<AgentMapLayout | null>(null);
  const [view, setView] = useState<View | null>(null);
  const [panning, setPanning] = useState(false);
  const [hover, setHover] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const select = useRouter().query.select;
  const look =
    LOOKS[select === "plain" || select === "line" ? select : "accent"];

  // Parents rebuild these arrays on every render; lay out again only when the content changes.
  const signature = JSON.stringify({ agents, calls });
  const data = useMemo(
    () => JSON.parse(signature) as { agents: MapAgent[]; calls: MapCall[] },
    [signature],
  );

  useEffect(() => {
    const host = hostRef.current;
    if (!host) {
      return;
    }
    const observer = new ResizeObserver(() => {
      setSize({ width: host.clientWidth, height: host.clientHeight });
      setView(null);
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
      layoutAgentMap({
        agents: data.agents.map((agent) => ({
          name: agent.name,
          nameWidth: measure(agent.name, NAME_TEXT),
          countWidth: agent.count === "" ? 0 : measure(agent.count, COUNT_TEXT),
        })),
        calls: data.calls.map((call) => ({
          from: call.from,
          to: call.to,
          calls: call.count,
          labelWidth: measure(compactNumberFormatter(call.count), CALLS_TEXT),
        })),
        width: size.width,
        height: size.height,
      }),
    );
    ruler.textContent = "";
  }, [data, size, fonts]);

  // Fitted and centred, never above 100% so text keeps its size.
  const fit = useMemo((): View | null => {
    if (!layout || !size) {
      return null;
    }
    const k = Math.min(
      1,
      (size.width - 2 * AGENT_MAP_PAD) / layout.width,
      (size.height - 2 * AGENT_MAP_PAD) / layout.height,
    );
    return {
      k,
      x: Math.round((size.width - layout.width * k) / 2),
      y: Math.round((size.height - layout.height * k) / 2),
    };
  }, [layout, size]);
  const current = view ?? fit;

  const zoomAt = (factor: number, cx: number, cy: number) => {
    if (!current) {
      return;
    }
    const k = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, current.k * factor));
    setView({
      k,
      x: cx - (cx - current.x) * (k / current.k),
      y: cy - (cy - current.y) * (k / current.k),
    });
  };
  const zoomBy = (factor: number) => {
    if (size) {
      zoomAt(factor, size.width / 2, size.height / 2);
    }
  };

  // Pinch or ctrl + wheel zooms; a plain wheel keeps scrolling the page.
  const wheel = useRef(zoomAt);
  useEffect(() => {
    wheel.current = zoomAt;
  });
  useEffect(() => {
    const host = hostRef.current;
    if (!host) {
      return;
    }
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) {
        return;
      }
      event.preventDefault();
      const box = host.getBoundingClientRect();
      wheel.current(
        Math.exp(-event.deltaY * 0.01),
        event.clientX - box.left,
        event.clientY - box.top,
      );
    };
    host.addEventListener("wheel", onWheel, { passive: false });
    return () => host.removeEventListener("wheel", onWheel);
  }, []);

  const startDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !current) {
      return;
    }
    drag.current = {
      active: true,
      moved: false,
      px: event.clientX,
      py: event.clientY,
      x: current.x,
      y: current.y,
    };
  };
  const moveDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const state = drag.current;
    if (!state.active || !current) {
      return;
    }
    const dx = event.clientX - state.px;
    const dy = event.clientY - state.py;
    if (!state.moved) {
      if (Math.hypot(dx, dy) < 4) {
        return;
      }
      state.moved = true;
      event.currentTarget.setPointerCapture(event.pointerId);
      setPanning(true);
    }
    setView({ k: current.k, x: state.x + dx, y: state.y + dy });
  };
  const endDrag = () => {
    drag.current.active = false;
    setPanning(false);
  };

  const known = new Set(data.agents.map((agent) => agent.name));
  const selected = picked !== null && known.has(picked) ? picked : null;
  const pointed =
    hover ?? (highlight !== null && known.has(highlight) ? highlight : null);
  const active = pointed ?? selected;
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
  const edges = layout?.edges ?? [];
  const touches = (edge: { from: string; to: string }) =>
    active !== null && (edge.from === active || edge.to === active);
  const quiet = edges.filter((edge) => !touches(edge));
  const lit = edges.filter(touches);
  const dim = active !== null;

  return (
    <div
      ref={hostRef}
      className={
        "ph-no-capture relative flex-1 touch-none overflow-hidden select-none " +
        (panning ? "cursor-grabbing" : "cursor-grab")
      }
      onPointerDown={startDrag}
      onPointerMove={moveDrag}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onClick={() => {
        if (!drag.current.moved) {
          setPicked(null);
        }
      }}
    >
      <div
        className="bg-background absolute top-3 left-3 z-10 flex cursor-default divide-x rounded-md border"
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
      >
        <div>
          <IconButton
            icon={Plus}
            label="Zoom in"
            onClick={() => zoomBy(1.25)}
          />
        </div>
        <div>
          <IconButton
            icon={Minus}
            label="Zoom out"
            onClick={() => zoomBy(0.8)}
          />
        </div>
        <div>
          <IconButton
            icon={Maximize}
            label="Fit"
            onClick={() => setView(null)}
          />
        </div>
      </div>
      <svg
        className="absolute inset-0 size-full"
        role="img"
        aria-label="Agents and the calls between them"
      >
        <text ref={rulerRef} className="invisible" aria-hidden />
        {layout && current && (
          <g
            transform={
              "translate(" +
              current.x +
              " " +
              current.y +
              ") scale(" +
              current.k +
              ")"
            }
          >
            {panel && layout.tray && (
              <rect
                className="fill-muted"
                x={layout.tray.x}
                y={layout.tray.y}
                width={layout.tray.width}
                height={layout.tray.height}
                rx={6}
              />
            )}
            {quiet.map((edge) => (
              <path
                key={edge.from + "\n" + edge.to}
                d={edge.band}
                strokeWidth={edge.bandWidth}
                className={
                  "fill-none " + (dim ? "stroke-muted" : "stroke-tertiary")
                }
              />
            ))}
            {/* One group, so overlapping bands do not add up. */}
            <g className={look.bands}>
              {lit.map((edge) => (
                <path
                  key={edge.from + "\n" + edge.to}
                  d={edge.band}
                  strokeWidth={edge.bandWidth}
                  className={"fill-none " + look.band}
                />
              ))}
            </g>
            {layout.nodes.map((node) => {
              const isSelected = node.name === selected;
              const isPointed = node.name === pointed && !isSelected;
              const faded = dim && !near.has(node.name);
              if (!look.halo || faded || (!isSelected && !isPointed)) {
                return null;
              }
              return (
                <rect
                  key={node.name}
                  x={node.x - R - 4}
                  y={node.y - R - 4}
                  width={2 * R + 8}
                  height={2 * R + 8}
                  rx={AGENT_MAP_CORNER + 2}
                  className={
                    "pointer-events-none " +
                    (isSelected
                      ? "fill-primary-accent/36"
                      : "fill-primary-accent/18")
                  }
                />
              );
            })}
            {[...quiet, ...lit].map((edge) => {
              const on = touches(edge);
              const tone = dim ? "faded" : "plain";
              return (
                <g
                  key={edge.from + "\n" + edge.to}
                  className="pointer-events-none"
                >
                  <path
                    d={edge.line}
                    strokeWidth={on ? 1.5 : 1.25}
                    className={"fill-none " + (on ? look.line : STROKE[tone])}
                  />
                  <path d={edge.head} className={on ? look.head : FILL[tone]} />
                </g>
              );
            })}
            {[...quiet, ...lit].map((edge) => {
              const on = touches(edge);
              return (
                <g
                  key={edge.from + "\n" + edge.to}
                  className="pointer-events-none"
                >
                  <rect
                    className="fill-background"
                    x={edge.label.x - edge.label.width / 2}
                    y={edge.label.y - AGENT_MAP_PATCH_HEIGHT / 2}
                    width={edge.label.width}
                    height={AGENT_MAP_PATCH_HEIGHT}
                    rx={4}
                  />
                  <text
                    x={edge.label.x}
                    y={edge.label.y + 4.25}
                    textAnchor="middle"
                    className={
                      "text-xs tabular-nums " +
                      (on ? look.calls : CALLS[dim ? "faded" : "plain"])
                    }
                  >
                    {compactNumberFormatter(edge.calls)}
                  </text>
                </g>
              );
            })}
            {layout.nodes.map((node) => {
              const isSelected = node.name === selected;
              const isPointed = node.name === pointed && !isSelected;
              const faded = dim && !near.has(node.name);
              return (
                <g
                  key={node.name}
                  className="cursor-pointer"
                  onPointerEnter={() => setHover(node.name)}
                  onPointerLeave={() => setHover(null)}
                  onClick={(event) => {
                    event.stopPropagation();
                    if (!drag.current.moved) {
                      setPicked(node.name);
                    }
                  }}
                >
                  <rect
                    fill="none"
                    pointerEvents="all"
                    x={node.x - R - 4}
                    y={node.y - R - 4}
                    width={node.width}
                    height={2 * R + 8}
                  />
                  <rect
                    className="fill-background"
                    x={node.x - R}
                    y={node.y - R}
                    width={2 * R}
                    height={2 * R}
                    rx={AGENT_MAP_CORNER}
                  />
                  <g
                    className={faded ? "opacity-40" : undefined}
                    style={{
                      color:
                        AGENT_COLORS[
                          identityOfAgent(node.name).color % AGENT_COLORS.length
                        ],
                    }}
                  >
                    <rect
                      className="fill-current/10 dark:fill-current/22"
                      x={node.x - R}
                      y={node.y - R}
                      width={2 * R}
                      height={2 * R}
                      rx={AGENT_MAP_CORNER}
                    />
                    <AgentMark
                      identity={identityOfAgent(node.name)}
                      size={MARK}
                      x={node.x - MARK / 2}
                      y={node.y - MARK / 2}
                    />
                    {(isSelected || isPointed) && !look.halo && (
                      <rect
                        fill="none"
                        x={node.x - R}
                        y={node.y - R}
                        width={2 * R}
                        height={2 * R}
                        rx={AGENT_MAP_CORNER}
                        strokeWidth={1.5}
                        className="stroke-current"
                      />
                    )}
                  </g>
                  {(isSelected || isPointed) && look.halo && (
                    <rect
                      fill="none"
                      x={node.x - R}
                      y={node.y - R}
                      width={2 * R}
                      height={2 * R}
                      rx={AGENT_MAP_CORNER}
                      strokeWidth={isSelected ? 2 : 1.5}
                      className={
                        isSelected && faded
                          ? "stroke-primary-accent/50"
                          : "stroke-primary-accent"
                      }
                    />
                  )}
                  <text
                    x={node.x + R + AGENT_MAP_LABEL_GAP}
                    y={node.y + 4.5}
                    className="text-sm tabular-nums"
                  >
                    <tspan
                      className={
                        (faded
                          ? "fill-foreground-tertiary"
                          : "fill-foreground") +
                        (isSelected ? " font-bold" : "")
                      }
                    >
                      {node.name}
                    </tspan>
                    {/* The count keeps its x when the name turns bold on select. */}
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
  );
}
