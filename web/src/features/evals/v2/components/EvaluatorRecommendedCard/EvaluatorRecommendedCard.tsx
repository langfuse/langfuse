import { CircleDot, ListTree } from "@langfuse/icons";

import { EvaluatorGalleryMethodBadge } from "@/src/features/evals/v2/components/EvaluatorGalleryMethodBadge/EvaluatorGalleryMethodBadge";
import { getGalleryTemplatePresentation } from "@/src/features/evals/v2/fns/templateGallery/galleryTemplatePresentation";
import { managedTemplateDefaultsToTraces } from "@/src/features/evals/v2/fns/templateGallery/managedTemplateDefaultsToTraces";
import type { GalleryTemplate } from "@/src/features/evals/v2/types/templateGallery";
import { cn } from "@/src/utils/tailwind";

import { EvaluatorGalleryScorePreview } from "./components/EvaluatorGalleryScorePreview/EvaluatorGalleryScorePreview";
import styles from "./EvaluatorRecommendedCard.module.css";

type EvaluatorRecommendedCardProps = {
  template: Extract<GalleryTemplate, { source: "managed" }>;
  onSelect: (template: GalleryTemplate) => void;
  traceEvalsAvailable?: boolean;
};

export function EvaluatorRecommendedCard({
  template,
  onSelect,
  traceEvalsAvailable = false,
}: EvaluatorRecommendedCardProps) {
  const { description, type } = getGalleryTemplatePresentation(template);
  const isTraceTarget = managedTemplateDefaultsToTraces(template);
  const TargetIcon = isTraceTarget ? ListTree : CircleDot;
  const targetLabel = isTraceTarget ? "Trace" : "Observation";
  const targetTooltip = isTraceTarget
    ? "Evaluates all messages in a trace"
    : "Evaluates a single observation";
  const handleSelect = () => onSelect(template);

  return (
    <button
      type="button"
      onClick={handleSelect}
      className="group/card h-full w-full cursor-pointer bg-transparent p-0 text-left"
    >
      <div
        className={cn(
          styles.card,
          "bg-popover relative flex h-full flex-col overflow-hidden rounded-lg border text-left",
        )}
      >
        <div className="px-3 pt-3">
          <EvaluatorGalleryScorePreview
            scores={template.previewScores}
            type={type}
          />
        </div>
        <div className="flex flex-1 flex-col px-3 pt-3 pb-3">
          <span
            className="line-clamp-2 text-xs font-bold"
            title={template.name}
          >
            {template.name}
          </span>
          <p
            className="text-muted-foreground mt-1 line-clamp-2 text-xs"
            title={description}
          >
            {description}
          </p>
        </div>
        <div className="flex min-w-0 items-center justify-between gap-2 px-3 pb-3">
          <EvaluatorGalleryMethodBadge type={type} />
          {traceEvalsAvailable ? (
            <span
              className="text-muted-foreground inline-flex min-w-0 items-center gap-1 text-xs whitespace-nowrap opacity-0 transition-opacity group-hover/card:opacity-100 group-focus-visible/card:opacity-100"
              title={targetTooltip}
            >
              <TargetIcon size="sm" aria-hidden="true" />
              <span className="truncate" title={targetTooltip}>
                {targetLabel}
              </span>
            </span>
          ) : null}
        </div>
      </div>
    </button>
  );
}
