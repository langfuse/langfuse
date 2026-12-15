import { type ReactNode } from "react";
import { formatCompactRelativeTime } from "@/src/utils/dates";
import { AgentMarkTile } from "./AgentMarkTile";
import { AgentMetricTile } from "./AgentMetricTile";

export type AgentStat = {
  label: string;
  value: string;
  note: string | null;
  busy?: boolean;
  /** Signed change against the previous period, such as "+12%". */
  change?: string | null;
  /** Whether a rise is good news; decides the colour of the change. */
  riseIsGood?: boolean;
  /** One value per bucket of the period. */
  trend?: number[];
};

/** Looks under review for the agent's name and numbers; `all` stacks them for comparison. */
const AGENT_SUMMARY_LOOKS = [
  "today",
  "strip",
  "header",
  "bare",
  "card",
  "spark",
] as const;
type AgentSummaryLook = (typeof AGENT_SUMMARY_LOOKS)[number];

const TITLES: Record<AgentSummaryLook, string> = {
  today: "A · Today",
  strip: "B · One strip",
  header: "C · In the header",
  bare: "D · Bare numbers",
  card: "E · One card",
  spark: "F · Change and sparkline",
};

/** Styles that draw the agent's name themselves. */
export const summaryOwnsHeading = (look: string) =>
  look === "header" || look === "card" || look === "all";

type SummaryProps = {
  name: string;
  marks: boolean;
  lastRun: Date | null | undefined;
  stats: AgentStat[];
};

function LastRun({ lastRun }: { lastRun: Date }) {
  return (
    <span
      className="text-muted-foreground shrink-0 text-xs"
      title={lastRun.toLocaleString()}
    >
      Last run {formatCompactRelativeTime(lastRun)}
    </span>
  );
}

function Heading({ name, marks, lastRun }: Omit<SummaryProps, "stats">) {
  return (
    <div className="flex items-center gap-3">
      {marks && <AgentMarkTile name={name} size="xl" />}
      <div className="flex min-w-0 flex-1 items-baseline justify-between gap-2">
        <h2 className="truncate text-xl font-bold" title={name}>
          {name}
        </h2>
        {lastRun && <LastRun lastRun={lastRun} />}
      </div>
    </div>
  );
}

function Cell({
  stat,
  padded,
  endOnWide,
  number = "text-xl",
}: {
  stat: AgentStat;
  padded?: boolean;
  /** Right-aligns the cell once its container is wide. */
  endOnWide?: boolean;
  number?: "text-xl" | "text-2xl";
}) {
  return (
    <div
      className={
        "flex flex-col gap-1" +
        (padded ? " p-3" : "") +
        (endOnWide ? " @3xl:items-end" : "")
      }
    >
      <dt className="text-muted-foreground text-xs">{stat.label}</dt>
      <dd
        className={"flex flex-col font-bold tabular-nums " + number}
        aria-busy={stat.busy}
      >
        {stat.value}
        {stat.note && (
          <span className="text-muted-foreground text-xs font-normal">
            {stat.note}
          </span>
        )}
      </dd>
    </div>
  );
}

/** A period's values as a thin line over a faint fill. */
function Spark({ values }: { values: number[] }) {
  const maximum = Math.max(...values, 0) || 1;
  const path = values
    .map(
      (value, index) =>
        (index === 0 ? "M" : "L") +
        (index / Math.max(1, values.length - 1)) * 160 +
        "," +
        (22 - (value / maximum) * 20),
    )
    .join(" ");
  return (
    <svg
      viewBox="0 0 160 24"
      preserveAspectRatio="none"
      className="text-muted-foreground block h-6 w-full"
      aria-hidden
    >
      <path d={path + " L160,24 L0,24 Z"} fill="currentColor" opacity={0.12} />
      <path
        d={path}
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

function SparkCell({ stat }: { stat: AgentStat }) {
  const rise = stat.change?.startsWith("+");
  const fall = stat.change?.startsWith("−");
  return (
    <div className="flex flex-col gap-1">
      <dt className="text-muted-foreground text-sm">{stat.label}</dt>
      <dd
        className="flex items-baseline gap-2 text-2xl font-bold tabular-nums"
        aria-busy={stat.busy}
      >
        {stat.value}
        {stat.change && (rise || fall) && (
          <span
            className={
              "text-sm font-normal " +
              (rise === (stat.riseIsGood ?? true)
                ? "text-dark-green"
                : "text-dark-red")
            }
          >
            {rise ? "↑" : "↓"} {stat.change.slice(1)}
          </span>
        )}
      </dd>
      {stat.trend && stat.trend.length > 1 && <Spark values={stat.trend} />}
    </div>
  );
}

function Numbers({
  look,
  stats,
}: {
  look: "today" | "strip" | "bare" | "spark";
  stats: AgentStat[];
}) {
  if (look === "spark")
    return (
      <dl className="grid grid-cols-3 gap-6">
        {stats.map((stat) => (
          <SparkCell key={stat.label} stat={stat} />
        ))}
      </dl>
    );
  if (look === "strip")
    return (
      <dl className="grid grid-cols-3 divide-x rounded-md border">
        {stats.map((stat) => (
          <Cell key={stat.label} stat={stat} padded />
        ))}
      </dl>
    );
  if (look === "bare")
    return (
      <dl className="grid grid-cols-3 gap-3 border-y py-3">
        {stats.map((stat) => (
          <Cell key={stat.label} stat={stat} number="text-2xl" />
        ))}
      </dl>
    );
  return (
    <dl className="grid grid-cols-3 gap-3">
      {stats.map((stat) => (
        <AgentMetricTile
          key={stat.label}
          label={stat.label}
          value={stat.value}
          note={stat.note}
          busy={stat.busy}
          stacked
        />
      ))}
    </dl>
  );
}

function Summary({
  look,
  withHeading,
  ...props
}: SummaryProps & { look: AgentSummaryLook; withHeading: boolean }) {
  const { name, marks, lastRun, stats } = props;
  if (look === "header")
    return (
      <div className="@container">
        <div className="flex flex-col gap-3 @3xl:flex-row @3xl:items-center @3xl:justify-between @3xl:gap-8">
          <div className="flex min-w-0 items-center gap-3">
            {marks && <AgentMarkTile name={name} size="xl" />}
            <div className="flex min-w-0 flex-col">
              <h2 className="truncate text-xl font-bold" title={name}>
                {name}
              </h2>
              {lastRun && <LastRun lastRun={lastRun} />}
            </div>
          </div>
          <dl className="grid grid-cols-3 gap-3 @3xl:flex @3xl:gap-8">
            {stats.map((stat) => (
              <Cell key={stat.label} stat={stat} endOnWide />
            ))}
          </dl>
        </div>
      </div>
    );
  if (look === "card")
    return (
      <div className="rounded-md border">
        <div className="p-3">
          <Heading name={name} marks={marks} lastRun={lastRun} />
        </div>
        <dl className="grid grid-cols-3 divide-x border-t">
          {stats.map((stat) => (
            <Cell key={stat.label} stat={stat} padded />
          ))}
        </dl>
      </div>
    );
  return (
    <div className="flex flex-col gap-3">
      {withHeading && <Heading name={name} marks={marks} lastRun={lastRun} />}
      <Numbers look={look} stats={stats} />
    </div>
  );
}

/** One look, or every look stacked under its letter. */
export function AgentSummaryStyles({
  look,
  ...props
}: SummaryProps & { look: string }): ReactNode {
  if (look === "all")
    return (
      <div className="flex flex-col gap-8">
        {AGENT_SUMMARY_LOOKS.map((each) => (
          <section key={each} className="flex flex-col gap-2">
            <p className="text-muted-foreground font-mono text-xs">
              {TITLES[each]}
            </p>
            <Summary {...props} look={each} withHeading />
          </section>
        ))}
      </div>
    );
  const known = AGENT_SUMMARY_LOOKS.find((each) => each === look) ?? "today";
  return <Summary {...props} look={known} withHeading={false} />;
}
