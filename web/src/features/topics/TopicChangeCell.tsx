import { cn } from "@/src/utils/tailwind";
import { type TopicChange } from "./topic-change-mock";

/** Gains are green, losses red; the larger the change, the stronger the colour. */
const GAIN_COLOR = "hsl(var(--chart-fill-7))";
const LOSS_COLOR = "hsl(var(--destructive))";
const FAINTEST_BAR = 0.3;

/** "+34%" or "−28%", with a real minus sign. */
function changeLabel(ratio: number) {
  const percent = Math.round(Math.abs(ratio) * 100);
  if (percent === 0) return "0%";
  return `${ratio < 0 ? "−" : "+"}${percent}%`;
}

/**
 * A bar from the middle that follows the change in percent, then the percentage. The bar shows
 * only in a wide container.
 */
export function TopicChangeCell({
  change,
  largestRatio,
}: {
  change: TopicChange;
  /** The relative change that fills half the bar. A new topic, with nothing to divide by, fills it. */
  largestRatio: number;
}) {
  const delta = change.now - change.before;
  const size =
    change.ratio === null
      ? Number(change.kind === "new")
      : Math.min(1, Math.abs(change.ratio) / largestRatio);
  return (
    <span className="flex items-center gap-3">
      {/* A gain grows right of the middle, a loss grows left. */}
      <span
        aria-hidden
        className="bg-muted relative hidden h-1 w-52 shrink-0 @3xl:block"
      >
        <span
          className="absolute inset-y-0"
          style={{
            width: `${size * 50}%`,
            backgroundColor: delta < 0 ? LOSS_COLOR : GAIN_COLOR,
            opacity: FAINTEST_BAR + (1 - FAINTEST_BAR) * size,
            ...(delta < 0 ? { right: "50%" } : { left: "50%" }),
          }}
        />
        <span className="bg-muted-foreground/40 absolute inset-y-[-3px] left-1/2 w-px" />
      </span>
      {change.ratio !== null && (
        <span
          className={cn(
            "font-mono text-xs tabular-nums",
            change.kind === "steady" && "text-muted-foreground",
          )}
        >
          {changeLabel(change.ratio)}
        </span>
      )}
    </span>
  );
}
