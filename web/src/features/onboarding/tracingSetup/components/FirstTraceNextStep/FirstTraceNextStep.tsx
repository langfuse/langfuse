import { ArrowUpRight, Lightbulb, X } from "@langfuse/icons";

import { HoverCard } from "@/src/components/design-system/HoverCard/HoverCard";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";

const WHAT_TO_CHECK_HREF =
  "https://langfuse.com/academy/evaluate/choosing-what-to-evaluate";

/** The one next step after a first trace: a pill toward a first evaluator with its close inside, and a hover card that links to what to check. */
export function FirstTraceNextStep({
  onTrackQuality,
  onDismiss,
  onAfterLearnMoreClick,
}: {
  onTrackQuality: () => void;
  onDismiss: () => void;
  onAfterLearnMoreClick: () => void;
}) {
  return (
    // One rounded shape around two sibling buttons, so the close's click never reaches the pill's.
    <span
      role="group"
      aria-label="Next step"
      className="inline-flex shrink-0 items-center rounded-full border text-xs font-bold whitespace-nowrap"
    >
      <HoverCard
        placement="bottom"
        content={
          <div className="flex w-64 flex-col gap-2 p-3 text-sm">
            <p>Pick what good looks like. Each trace gets a quality score.</p>
            <a
              href={WHAT_TO_CHECK_HREF}
              target="_blank"
              // on langfuse.com, which keeps the referrer, as the setup's other links do
              rel="noopener"
              onClick={onAfterLearnMoreClick}
              className="hover:text-foreground text-muted-foreground inline-flex w-fit items-center gap-1 underline"
            >
              Learn what to check
              <ArrowUpRight size="base" color="muted" aria-hidden="true" />
            </a>
          </div>
        }
      >
        {({ getTriggerProps }) => (
          <button
            type="button"
            className="hover:bg-muted/50 hover:text-foreground inline-flex items-center gap-1.5 rounded-l-full py-0.5 pr-1 pl-2"
            {...getTriggerProps({ onClick: onTrackQuality })}
          >
            <Lightbulb size="sm" aria-hidden />
            Track your AI&apos;s quality
          </button>
        )}
      </HoverCard>
      <span className="flex pr-1">
        <IconButton
          icon={X}
          label="Close next step"
          variant="plain"
          size="xsTouch"
          onClick={onDismiss}
        />
      </span>
    </span>
  );
}
