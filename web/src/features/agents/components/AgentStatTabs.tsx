/** A number in the switch; `change` sits next to it. */
export type AgentStatTab = {
  label: string;
  value: string;
  /** Zero or missing: drawn in the faintest text colour. */
  muted?: boolean;
  busy?: boolean;
  /** The signed change against the period before, and how it reads. */
  change?: { text: string; tone: "good" | "bad" | null } | null;
};

const CHANGE_TONE = {
  good: "text-dark-green",
  bad: "text-dark-red",
  none: "text-muted-foreground",
};

const CELL =
  "focus-visible:inset-ring-foreground/40 border-1x flex flex-1 flex-col border-x border-b border-transparent p-3 text-left @2xl:-mt-px @2xl:border-t focus-visible:inset-ring focus-visible:outline-hidden";
const PICKED = "bg-background rounded-t-md";
const IDLE = "hover:bg-background border-b-border";
const FOOT = "pointer-events-none absolute z-10 hidden @2xl:block";
/** Covers the last stretch of an idle cell's side border and fills its foot. */
const IDLE_FOOT_FILL = "M0 0H1V11.6A7 7 0 0 0 7 15H0Z";
/** Mirrors a shape drawn for a cell's right side onto its left. */
const sideClass = (side: Side, right: string, left: string) =>
  side === "right" ? right : left + " -scale-x-100";

type Side = "left" | "right";

/**
 * Carries a cell's side border out into the line under its neighbour, as on a
 * browser tab. Drawn for `rounded-md` (6px) plus the 1px line. A picked cell's
 * foot opens into the chart. An idle one keeps the line under it whole, and its
 * side border fades out over its last stretch as it curves into that line.
 */
function TabFoot({ side, picked }: { side: Side; picked: boolean }) {
  const place = " bottom-0 " + sideClass(side, "-right-1.5", "-left-1.5");
  if (picked) {
    return (
      <svg
        aria-hidden
        width={7}
        height={7}
        viewBox="0 0 7 7"
        className={FOOT + place}
      >
        <path d="M0 0A7 7 0 0 0 7 7H0Z" className="fill-background" />
        <path
          d="M.5 0A6.5 6.5 0 0 0 7 6.5"
          className="stroke-border"
          fill="none"
        />
      </svg>
    );
  }
  return (
    <>
      <svg
        aria-hidden
        width={7}
        height={15}
        viewBox="0 0 7 15"
        className={FOOT + place}
      >
        <path d={IDLE_FOOT_FILL} className="fill-background" />
        <path
          d={IDLE_FOOT_FILL}
          className="fill-muted/50 group-hover/tab:fill-transparent"
        />
        <path d="M0 14.5H7" className="stroke-border" />
      </svg>
      <svg
        aria-hidden
        width={7}
        height={15}
        viewBox="0 0 7 15"
        className={FOOT + place + " mask-b-from-0"}
      >
        <path
          d="M.5 0V8A6.5 6.5 0 0 0 7 14.5"
          className="stroke-border"
          fill="none"
        />
      </svg>
    </>
  );
}

/**
 * Rounds the chart's top corner under an idle cell at the panel's edge: the
 * line under the cell bends down into the panel's border.
 */
function ChartCorner({ side }: { side: Side }) {
  return (
    <svg
      aria-hidden
      width={7}
      height={7}
      viewBox="0 0 7 7"
      className={FOOT + " -bottom-1.5 " + sideClass(side, "right-0", "left-0")}
    >
      <path d="M0 0H7V5.3A7.5 7.5 0 0 0 0 .5Z" className="fill-background" />
      <path
        d="M0 0H7V5.3A7.5 7.5 0 0 0 0 .5Z"
        className="fill-muted/50 group-hover/tab:fill-transparent"
      />
      <path
        d="M0 .5A7.5 7.5 0 0 1 7.5 8"
        className="stroke-border"
        fill="none"
      />
    </svg>
  );
}

/**
 * An agent's key numbers as the switch for the chart under them. The picked
 * number is a tab: white and joined to the chart. The other cells turn their
 * border, round corner and foot away from it.
 */
export function AgentStatTabs({
  stats,
  selected,
  onSelect,
  compact = false,
}: {
  stats: AgentStatTab[];
  selected: string;
  onSelect: (label: string) => void;
  /** Smaller numbers, closer to their labels. */
  compact?: boolean;
}) {
  const picked = stats.findIndex((stat) => stat.label === selected);
  return (
    <div className="@container">
      <div
        role="group"
        aria-label="Chart"
        className="grid grid-cols-2 @2xl:grid-cols-4"
      >
        {stats.map((stat, index) => {
          const active = index === picked;
          const first = index === 0;
          const last = index === stats.length - 1;
          const side: Side = index < picked ? "left" : "right";
          const left = active ? !first : side === "left" && !first;
          const right = active ? !last : side === "right" && !last;
          const edge = side === "right" ? last : first;
          return (
            <div
              key={stat.label}
              className="group/tab bg-background relative flex"
            >
              <div className="bg-muted/50 flex flex-1">
                <button
                  type="button"
                  aria-pressed={active}
                  onClick={() => onSelect(stat.label)}
                  className={[
                    CELL,
                    compact ? "gap-0.5" : "gap-2",
                    active ? PICKED : IDLE,
                    !active && side === "left" ? "rounded-tl-md" : "",
                    !active && side === "right" ? "rounded-tr-md" : "",
                    left ? "border-l-border" : "",
                    right ? "border-r-border" : "",
                    left || right ? "border-t-border" : "",
                  ].join(" ")}
                >
                  <span className="text-muted-foreground text-sm">
                    {stat.label}
                  </span>
                  <span className="flex flex-wrap items-baseline gap-x-2">
                    <span
                      className={
                        (compact ? "text-lg" : "text-2xl") +
                        " font-bold tabular-nums" +
                        (stat.muted ? " text-foreground-tertiary" : "")
                      }
                      aria-busy={stat.busy}
                    >
                      {stat.value}
                    </span>
                    {stat.change && (
                      <span
                        className={
                          (compact ? "text-xs" : "text-sm") +
                          " tabular-nums " +
                          CHANGE_TONE[stat.change.tone ?? "none"]
                        }
                      >
                        {stat.change.text}
                      </span>
                    )}
                  </span>
                </button>
              </div>
              {left && <TabFoot side="left" picked={active} />}
              {right && <TabFoot side="right" picked={active} />}
              {!active && edge && <ChartCorner side={side} />}
            </div>
          );
        })}
      </div>
    </div>
  );
}
