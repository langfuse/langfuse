import { Badge } from "@/src/components/design-system/Badge/Badge";
import { CustomTooltip } from "@/src/components/design-system/CustomTooltip/CustomTooltip";
import {
  TOPIC_STATUS_METADATA,
  type TopicCategoryHue,
  type TopicNonCompleteStatus,
} from "./topic-status-badges";

export type TopicStatusOrLabelBadgeProps =
  | {
      kind: "status";
      status: TopicNonCompleteStatus;
      size?: "sm" | "md" | "default";
      shouldWrap?: boolean;
    }
  | {
      kind: "category";
      text: string;
      color: TopicCategoryHue;
      description?: string;
      size?: "sm" | "md" | "default";
      shouldWrap?: boolean;
    };

/**
 * Unified badge grammar for Topics non-summary states and categorical facet labels.
 * Wraps the design-system `Badge` with a structured hover tooltip that names
 * whether the outcome was decided by the summary model or enforced by Langfuse.
 */
export function TopicStatusOrLabelBadge(props: TopicStatusOrLabelBadgeProps) {
  const size = props.size ?? "sm";
  const shouldWrap = props.shouldWrap ?? false;

  if (props.kind === "category") {
    return (
      <CustomTooltip
        width="compact"
        padding="uniform"
        content={
          <div className="flex flex-col gap-1.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-foreground font-bold break-words">
                {props.text}
              </span>
              <span className="text-muted-foreground font-mono text-[11px]">
                Model · Category label
              </span>
            </div>
            <p className="text-muted-foreground leading-relaxed text-pretty">
              {props.description ??
                "Category label chosen by the summary model from this facet's configured options."}
            </p>
          </div>
        }
      >
        {({ getTriggerProps }) => (
          <span
            {...getTriggerProps()}
            tabIndex={0}
            className="focus-visible:ring-ring inline-flex max-w-full min-w-0 cursor-help rounded-sm focus-visible:ring-2 focus-visible:outline-hidden"
          >
            <Badge
              text={props.text}
              color={props.color}
              size={size}
              shouldWrap={shouldWrap}
              title=""
            />
          </span>
        )}
      </CustomTooltip>
    );
  }

  const meta = TOPIC_STATUS_METADATA[props.status];
  const OriginIcon = meta.icon;

  return (
    <CustomTooltip
      width="compact"
      padding="uniform"
      content={
        <div className="flex flex-col gap-1.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-foreground inline-flex items-center gap-1.5 font-bold">
              <OriginIcon aria-hidden size="sm" />
              {meta.label}
            </span>
            <span className="bg-muted text-foreground-secondary rounded-sm px-1.5 py-0.5 font-mono text-[11px]">
              {meta.originLabel}
            </span>
          </div>
          <p className="text-muted-foreground leading-relaxed text-pretty">
            {meta.description}
          </p>
          <span className="text-muted-foreground font-mono text-[11px]">
            {meta.originTag} · status: {meta.key}
          </span>
        </div>
      }
    >
      {({ getTriggerProps }) => (
        <span
          {...getTriggerProps()}
          tabIndex={0}
          className="focus-visible:ring-ring inline-flex max-w-full min-w-0 cursor-help rounded-sm focus-visible:ring-2 focus-visible:outline-hidden"
        >
          <Badge
            text={meta.label}
            color={meta.color}
            size={size}
            leadingIcon={meta.icon}
            shouldWrap={shouldWrap}
            title=""
          />
        </span>
      )}
    </CustomTooltip>
  );
}
