import Link from "next/link";
import { useTheme } from "next-themes";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ChartMarkTooltip } from "@/src/components/design-system/charts/ChartMarkTooltip/ChartMarkTooltip";
import { formatNumber } from "@/src/fns/formatting/formatNumber.pure";
import { identityOfAgent } from "../../marks/agentMarks";
import { type FanOutMeasure } from "./fanOutFlows";
import {
  FAN_OUT_BAR,
  FAN_OUT_LABEL_OFFSET,
  type FanOutBand,
  type FanOutLayout,
  type FanOutLink,
  type FanOutNode,
  type FanOutPlacedNode,
  layoutFanOut,
} from "./fanOutLayout";
import {
  FAN_OUT_NEUTRAL,
  FAN_OUT_PALETTES,
  type FanOutColorMode,
} from "./fanOutPalette";

const STEPS = ["Entry", "Called first", "Second", "Third", "Last"];
/** Room above the chart for the column headers. */
const HEAD = 52;
/** The least height the bars are drawn for when the chart fits a given room. */
const MIN_HEIGHT = 320;
const GUIDE_TOP = -48;
const STEP_BASELINE = -32.5;
const TOTAL_BASELINE = -13.5;
const LABEL_HEIGHT = 32;
const NAME_BASELINE = 13;
const COUNT_BASELINE = 29;
/** Soft glow in the surface colour, so a label stays readable on a band. */
const HALO = [2, 4]
  .map((blur) => `0 0 ${blur}px hsl(var(--background))`)
  .join(", ");

const STEP_TEXT = "text-xs font-bold";
const NAME_TEXT = "text-sm font-bold";
const MONO_TEXT = "text-2xs font-mono";

const formatCount = (value: number) =>
  formatNumber(value, {
    notation: "compact",
    maximumFractionDigits: value >= 10_000 ? 0 : 1,
  });

function columnLabel(count: number, unit: FanOutMeasure) {
  return formatCount(count) + " " + (count === 1 ? unit.slice(0, -1) : unit);
}

function bandHint(opensTrace: boolean, opensTraces: boolean) {
  if (opensTrace) return "Click to open a trace";
  return opensTraces ? "Click to open traces" : undefined;
}

type Measured = {
  layout: FanOutLayout;
  /** Width of each node's label, by node id. */
  labels: Map<string, number>;
};

/**
 * Traces from the entry bar through the agents they reach, one column per call depth. Band width
 * carries the traces between two agents.
 */
export function AgentFanOut({
  nodes,
  links,
  steps = STEPS,
  colorMode = "candy",
  unit = "traces",
  label = "Agent fan out",
  spread = false,
  hrefOf,
  tracesHrefOf,
  openTraceOf,
  highlight = null,
  height,
  minBar,
  colorOf = (agent) => identityOfAgent(agent).color,
  colorSlotOf,
}: {
  nodes: FanOutNode[];
  links: FanOutLink[];
  /** Column titles, left to right. */
  steps?: string[];
  colorMode?: FanOutColorMode;
  /** What the values count. */
  unit?: FanOutMeasure;
  /** Accessible name of the chart. */
  label?: string;
  /** Space the columns evenly across the width. */
  spread?: boolean;
  /** Where a bar leads, by its name and id; null for a bar that leads nowhere. */
  hrefOf: (name: string, id: string) => string | null;
  /** The traces behind a band, by the names of the bar it reaches and the bar it leaves. */
  tracesHrefOf: (target: string, source: string) => string | null;
  /** Opens one trace behind a call between two agents; null when none is known. */
  openTraceOf?: (target: string, source: string) => (() => void) | null;
  /** An agent pointed at elsewhere on the page. */
  highlight?: string | null;
  /** Room for the chart with its column headers; the bars are drawn to fit it. */
  height?: number;
  /** Shortest bar, in px. Short counts stay visible; taller bars keep their scale. */
  minBar?: number;
  /** The agent's slot in a palette that colours by identity. */
  colorOf?: (agent: string) => number;
  /** A bar's palette slot by its id; overrides the palette's own rule. */
  colorSlotOf?: (id: string) => number;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const rulerRef = useRef<SVGTextElement>(null);
  const gradientId = "fan-out-" + useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const { resolvedTheme } = useTheme();
  const [width, setWidth] = useState<number | null>(null);
  const [fonts, setFonts] = useState(0);
  const [measured, setMeasured] = useState<Measured | null>(null);
  const [pointed, setPointed] = useState<string | null>(null);
  const [tabbed, setTabbed] = useState<string | null>(null);
  const [hoverBand, setHoverBand] = useState<string | null>(null);

  // Parents rebuild these arrays on every render; lay out again only when the content changes.
  const signature = JSON.stringify({ nodes, links, steps });
  const data = useMemo(
    () =>
      JSON.parse(signature) as {
        nodes: FanOutNode[];
        links: FanOutLink[];
        steps: string[];
      },
    [signature],
  );

  useEffect(() => {
    const host = hostRef.current;
    if (!host) {
      return;
    }
    const observer = new ResizeObserver(() => setWidth(host.clientWidth));
    observer.observe(host);
    return () => observer.disconnect();
  }, []);

  // Text is measured, so lay out again once the fonts are in.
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
    const labels = new Map(
      data.nodes.map((node) => [
        node.id,
        Math.max(
          measure(node.name, NAME_TEXT),
          measure(formatCount(node.sampleCount ?? node.value), MONO_TEXT),
        ),
      ]),
    );
    const sums = data.steps.map(
      (_, column) =>
        data.nodes.find((node) => node.column === column)?.columnCount ??
        data.nodes
          .filter((node) => node.column === column)
          .reduce((sum, node) => sum + node.value, 0),
    );
    const textWidths = data.steps.map((step, column) =>
      Math.max(
        measure(step, STEP_TEXT),
        measure(columnLabel(sums[column], unit), MONO_TEXT),
        ...data.nodes
          .filter((node) => node.column === column)
          .map((node) => labels.get(node.id) ?? 0),
      ),
    );
    setMeasured({
      layout: layoutFanOut({
        ...data,
        width,
        textWidths,
        spread,
        minBar,
        height:
          height === undefined
            ? undefined
            : Math.max(MIN_HEIGHT, height - HEAD),
      }),
      labels,
    });
    ruler.setAttribute("class", "invisible");
    ruler.textContent = "";
  }, [data, width, fonts, unit, spread, height, minBar]);

  const layout = measured?.layout ?? null;
  const bands = layout?.bands ?? [];
  const mode = resolvedTheme === "dark" ? "dark" : "light";
  const palette = FAN_OUT_PALETTES[colorMode];
  const bySize = (layout?.nodes ?? [])
    .filter((node) => node.kind === "agent")
    .toSorted((a, b) => b.value - a.value)
    .map((node) => node.id);
  const slotOf = (node: FanOutPlacedNode) => {
    if (colorSlotOf) {
      return colorSlotOf(node.id) % palette.bars[mode].length;
    }
    return (
      (palette.assign === "size"
        ? bySize.indexOf(node.id)
        : colorOf(node.name)) % palette.bars[mode].length
    );
  };
  const barColor = (node: FanOutPlacedNode) =>
    node.kind === "agent"
      ? palette.bars[mode][slotOf(node)]
      : FAN_OUT_NEUTRAL.bar;
  const bandColor = (node: FanOutPlacedNode) =>
    node.kind === "agent"
      ? palette.bands[mode][slotOf(node)]
      : FAN_OUT_NEUTRAL.band;
  const fadeOf = (band: FanOutBand) =>
    band.source.kind === "agent" && band.target.kind === "agent"
      ? palette.fade[mode]
      : [FAN_OUT_NEUTRAL.fade[mode], FAN_OUT_NEUTRAL.fade[mode]];

  // The path through an agent: everything that leads to it and everything it leads to.
  const known = new Set((layout?.nodes ?? []).map((node) => node.id));
  const fromList = highlight === null ? null : "agent:" + highlight;
  const active =
    pointed ??
    tabbed ??
    (fromList !== null && known.has(fromList) ? fromList : null);
  const walk = (
    start: string,
    near: "source" | "target",
    far: "source" | "target",
  ) => {
    const reached = new Set([start]);
    const queue = [start];
    for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
      for (const band of bands) {
        if (band[near].id === next && !reached.has(band[far].id)) {
          reached.add(band[far].id);
          queue.push(band[far].id);
        }
      }
    }
    return reached;
  };
  const before = active === null ? null : walk(active, "target", "source");
  const after = active === null ? null : walk(active, "source", "target");
  const nodeOnPath = (id: string) =>
    before === null || after === null || before.has(id) || after.has(id);
  const bandOnPath = (band: FanOutBand) =>
    before === null ||
    after === null ||
    (before.has(band.source.id) && before.has(band.target.id)) ||
    (after.has(band.source.id) && after.has(band.target.id));
  const activeBand = hoverBand;
  const bandOpacity = (band: FanOutBand) => {
    if (activeBand !== null) {
      return activeBand === band.key ? 0.5 : 0.35;
    }
    return bandOnPath(band) ? 1 : 0.25;
  };

  return (
    <div ref={hostRef} className="ph-no-capture overflow-x-auto">
      <svg
        className="block"
        width={layout?.width ?? 0}
        height={layout ? HEAD + layout.height : 0}
        role="group"
        aria-label={label}
      >
        <text ref={rulerRef} className="invisible" aria-hidden />
        {layout && measured && (
          <g transform={"translate(0 " + HEAD + ")"}>
            <defs>
              {bands.map((band, index) => {
                const [near, far] = fadeOf(band);
                return (
                  <linearGradient
                    key={band.key}
                    id={gradientId + "-" + index}
                    gradientUnits="userSpaceOnUse"
                    x1={band.source.x + FAN_OUT_BAR}
                    x2={band.target.x}
                    y1={0}
                    y2={0}
                  >
                    <stop
                      offset={0}
                      stopColor={bandColor(band.source)}
                      stopOpacity={near}
                    />
                    <stop
                      offset={1}
                      stopColor={bandColor(band.target)}
                      stopOpacity={far}
                    />
                  </linearGradient>
                );
              })}
            </defs>
            <g pointerEvents="none" aria-hidden>
              {layout.columns.map((column) => (
                <rect
                  key={column.column}
                  className="fill-border"
                  x={column.x}
                  y={GUIDE_TOP}
                  width={1}
                  height={layout.height - GUIDE_TOP}
                />
              ))}
            </g>
            <ChartMarkTooltip>
              {({ getMarkProps }) => (
                <>
                  {bands.map((band, index) => {
                    const href =
                      band.target.kind === "agent"
                        ? tracesHrefOf(band.target.name, band.source.name)
                        : null;
                    const openTrace =
                      band.source.kind === "agent" &&
                      band.target.kind === "agent"
                        ? (openTraceOf?.(band.target.name, band.source.name) ??
                          null)
                        : null;
                    const tip = getMarkProps({
                      index,
                      heading: band.source.name + " → " + band.target.name,
                      hint: bandHint(openTrace !== null, href !== null),
                      label: unit === "runs" ? "Runs" : "Traces",
                      value: formatCount(band.value),
                    });
                    const ribbon = (
                      <path
                        d={band.d}
                        fill={
                          activeBand === band.key
                            ? bandColor(band.source)
                            : "url(#" + gradientId + "-" + index + ")"
                        }
                        fillOpacity={bandOpacity(band)}
                        onPointerEnter={(event) => {
                          setHoverBand(band.key);
                          tip.onPointerEnter(event);
                        }}
                        onPointerMove={tip.onPointerMove}
                        onPointerLeave={() => {
                          setHoverBand(null);
                          tip.onPointerLeave();
                        }}
                      />
                    );
                    if (openTrace !== null) {
                      return (
                        <g
                          key={band.key}
                          role="button"
                          tabIndex={0}
                          className="cursor-pointer"
                          aria-label={
                            "Open a trace from " +
                            band.source.name +
                            " to " +
                            band.target.name
                          }
                          onClick={openTrace}
                          onKeyDown={(event) => {
                            if (event.key !== "Enter" && event.key !== " ")
                              return;
                            event.preventDefault();
                            openTrace();
                          }}
                          onFocus={(event) => {
                            setHoverBand(band.key);
                            tip.onFocus(event);
                          }}
                          onBlur={() => {
                            setHoverBand(null);
                            tip.onBlur();
                          }}
                        >
                          {ribbon}
                        </g>
                      );
                    }
                    if (href === null) return <g key={band.key}>{ribbon}</g>;
                    return (
                      <Link
                        key={band.key}
                        href={href}
                        prefetch={false}
                        aria-label={
                          "Open traces from " +
                          band.source.name +
                          " to " +
                          band.target.name
                        }
                        onFocus={(event) => {
                          setHoverBand(band.key);
                          tip.onFocus(event);
                        }}
                        onBlur={() => {
                          setHoverBand(null);
                          tip.onBlur();
                        }}
                      >
                        {ribbon}
                      </Link>
                    );
                  })}
                </>
              )}
            </ChartMarkTooltip>
            {layout.nodes.map((node) => {
              const onPath = activeBand !== null || nodeOnPath(node.id);
              const textX = layout.columns[node.column].textX;
              const labelWidth = measured.labels.get(node.id) ?? 0;
              const top = Math.round(
                node.y + node.height / 2 - LABEL_HEIGHT / 2,
              );
              const bar = (
                <rect
                  x={node.x}
                  y={node.y}
                  width={FAN_OUT_BAR}
                  height={node.height}
                  fill={barColor(node)}
                  opacity={onPath ? undefined : 0.25}
                />
              );
              const label = (
                <g opacity={onPath ? undefined : 0.35}>
                  <text
                    x={textX}
                    y={top + NAME_BASELINE}
                    className={NAME_TEXT + " fill-foreground"}
                    style={{ textShadow: HALO }}
                  >
                    {node.name}
                  </text>
                  <text
                    x={textX}
                    y={top + COUNT_BASELINE}
                    className={MONO_TEXT}
                    style={{ textShadow: HALO }}
                  >
                    <tspan className="fill-foreground/75">
                      {formatCount(node.sampleCount ?? node.value)}
                    </tspan>
                  </text>
                </g>
              );
              const href =
                node.kind === "agent" ? hrefOf(node.name, node.id) : null;
              if (href === null) {
                return (
                  <g
                    key={node.id}
                    onPointerEnter={() => setPointed(node.id)}
                    onPointerLeave={() => setPointed(null)}
                  >
                    {bar}
                    {label}
                  </g>
                );
              }
              return (
                <Link
                  key={node.id}
                  href={href}
                  prefetch={false}
                  aria-label={node.name}
                  className="outline-hidden"
                  onPointerEnter={() => setPointed(node.id)}
                  onPointerLeave={() => setPointed(null)}
                  onFocus={(event) => {
                    if (event.currentTarget.matches(":focus-visible")) {
                      setTabbed(node.id);
                    }
                  }}
                  onBlur={() => setTabbed(null)}
                >
                  <rect
                    fill="none"
                    pointerEvents="all"
                    x={node.x - 2}
                    y={node.y}
                    width={FAN_OUT_BAR + 4}
                    height={node.height}
                  />
                  <rect
                    fill="none"
                    pointerEvents="all"
                    x={node.x + FAN_OUT_BAR}
                    y={top}
                    width={FAN_OUT_LABEL_OFFSET + labelWidth + 4}
                    height={LABEL_HEIGHT}
                  />
                  {tabbed === node.id && (
                    <rect
                      className="stroke-ring fill-none"
                      strokeWidth={2}
                      rx={4}
                      x={node.x - 3}
                      y={Math.min(node.y, top) - 3}
                      width={textX - node.x + labelWidth + 10}
                      height={
                        Math.max(node.y + node.height, top + LABEL_HEIGHT) -
                        Math.min(node.y, top) +
                        6
                      }
                    />
                  )}
                  {bar}
                  {label}
                </Link>
              );
            })}
            <g>
              {layout.columns.map((column) => (
                <g key={column.column}>
                  <text
                    x={column.textX}
                    y={STEP_BASELINE}
                    className={STEP_TEXT + " fill-foreground"}
                  >
                    {data.steps[column.column]}
                  </text>
                  <text
                    x={column.textX}
                    y={TOTAL_BASELINE}
                    className={MONO_TEXT + " fill-muted-foreground"}
                  >
                    {columnLabel(column.total, unit)}
                  </text>
                </g>
              ))}
            </g>
          </g>
        )}
      </svg>
    </div>
  );
}
