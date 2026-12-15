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
import { HoverCard } from "@/src/components/design-system/HoverCard/HoverCard";
import { compactNumberFormatter } from "@/src/fns/formatting/compactNumberFormatter.pure";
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
const GUIDE_TOP = -48;
const STEP_BASELINE = -32.5;
const TOTAL_BASELINE = -13.5;
const LABEL_HEIGHT = 32;
const NAME_BASELINE = 13;
const COUNT_BASELINE = 29;
const COUNT_GAP = 6;
/** Soft glow in the surface colour, so a label stays readable on a band. */
const HALO = [2, 4]
  .map((blur) => `0 0 ${blur}px hsl(var(--background))`)
  .join(", ");

const STEP_TEXT = "text-xs font-bold";
const NAME_TEXT = "text-sm font-bold";
const MONO_TEXT = "text-2xs font-mono";

const formatCount = (value: number) =>
  compactNumberFormatter(value, value >= 10_000 ? 0 : 1);
const formatShare = (value: number, total: number) =>
  ((value / total) * 100).toFixed(1) + "%";

type Measured = {
  layout: FanOutLayout;
  /** Width of each node's label, by node id. */
  labels: Map<string, number>;
};

function BandCard({
  band,
  href,
  unit,
}: {
  band: FanOutBand;
  href: string | null;
  unit: FanOutMeasure;
}) {
  return (
    <div className="grid min-w-32 gap-1.5 px-2.5 py-1.5 text-xs">
      <p className="flex items-center gap-1.5 font-bold whitespace-nowrap">
        {band.source.name}
        <span className="text-muted-foreground font-normal">→</span>
        {band.target.name}
      </p>
      <p className="text-muted-foreground flex items-center justify-between gap-x-3 leading-tight">
        <span>{unit === "runs" ? "Runs" : "Traces"}</span>
        <span className="text-foreground font-mono whitespace-nowrap tabular-nums">
          {formatCount(band.value)}
        </span>
      </p>
      <p className="text-muted-foreground flex items-center justify-between gap-x-3 leading-tight">
        <span className="whitespace-nowrap">Share of {band.source.name}</span>
        <span className="text-foreground font-mono whitespace-nowrap tabular-nums">
          {Math.round((band.value / band.source.value) * 100)}%
        </span>
      </p>
      {href !== null && (
        <Link
          href={href}
          prefetch={false}
          className="text-dark-blue w-fit hover:underline"
        >
          Open traces →
        </Link>
      )}
    </div>
  );
}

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
  whole,
  spread = false,
  hrefOf,
  tracesHrefOf,
  highlight = null,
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
  /** What a bar's share is taken of. Defaults to the entry bar, or the largest first call. */
  whole?: number;
  /** Space the columns evenly across the width. */
  spread?: boolean;
  /** Where a bar leads, by its name and id; null for a bar that leads nowhere. */
  hrefOf: (name: string, id: string) => string | null;
  /** The traces behind a band, by the names of the bar it reaches and the bar it leaves. */
  tracesHrefOf: (target: string, source: string) => string | null;
  /** An agent pointed at elsewhere on the page. */
  highlight?: string | null;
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
  const [openBand, setOpenBand] = useState<string | null>(null);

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
  const total =
    whole ??
    data.nodes.find((node) => node.kind === "entry")?.value ??
    Math.max(
      0,
      ...data.nodes
        .filter((node) => node.column === 1)
        .map((node) => node.value),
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
      data.nodes.map((node) => {
        const share =
          node.kind === "entry" || total === 0
            ? 0
            : COUNT_GAP + measure(formatShare(node.value, total), MONO_TEXT);
        return [
          node.id,
          Math.max(
            measure(node.name, NAME_TEXT),
            measure(formatCount(node.value), MONO_TEXT) + share,
          ),
        ];
      }),
    );
    const sums = data.steps.map((_, column) =>
      data.nodes
        .filter((node) => node.column === column)
        .reduce((sum, node) => sum + node.value, 0),
    );
    const textWidths = data.steps.map((step, column) =>
      Math.max(
        measure(step, STEP_TEXT),
        measure(formatCount(sums[column]) + " " + unit, MONO_TEXT),
        ...data.nodes
          .filter((node) => node.column === column)
          .map((node) => labels.get(node.id) ?? 0),
      ),
    );
    setMeasured({
      layout: layoutFanOut({ ...data, width, textWidths, spread }),
      labels,
    });
    ruler.setAttribute("class", "invisible");
    ruler.textContent = "";
  }, [data, width, fonts, total, unit, spread]);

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
  const activeBand = hoverBand ?? openBand;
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
            {bands.map((band, index) => (
              <HoverCard
                key={band.key}
                placement="top"
                content={
                  <BandCard
                    unit={unit}
                    band={band}
                    href={
                      band.target.kind === "agent"
                        ? tracesHrefOf(band.target.name, band.source.name)
                        : null
                    }
                  />
                }
                onOpenChange={(open) =>
                  setOpenBand((current) => {
                    if (open) {
                      return band.key;
                    }
                    return current === band.key ? null : current;
                  })
                }
              >
                {({ getTriggerProps }) => (
                  <path
                    {...getTriggerProps({
                      onPointerEnter: () => setHoverBand(band.key),
                      onPointerLeave: () => setHoverBand(null),
                    })}
                    d={band.d}
                    fill={
                      activeBand === band.key
                        ? bandColor(band.source)
                        : "url(#" + gradientId + "-" + index + ")"
                    }
                    fillOpacity={bandOpacity(band)}
                  />
                )}
              </HoverCard>
            ))}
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
                      {formatCount(node.value)}
                    </tspan>
                    {node.kind !== "entry" && total > 0 && (
                      <tspan dx={COUNT_GAP} className="fill-muted-foreground">
                        {formatShare(node.value, total)}
                      </tspan>
                    )}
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
                    {formatCount(column.total)} {unit}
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
