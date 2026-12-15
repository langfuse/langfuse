import { EvalTemplateTypeEnum, type EvalTemplateType } from "@langfuse/shared";
import { type ComponentProps } from "react";

import { TemplatePreview } from "@/src/components/TemplatePreview/TemplatePreview";
import type { ManagedTemplate } from "@/src/features/evals/v2/types/templateGallery";

const MAX_VISIBLE_SCORES = 1;

const HUE = {
  [EvalTemplateTypeEnum.LLM_AS_JUDGE]: "blue",
  [EvalTemplateTypeEnum.DECISION_MODEL]: "violet",
  [EvalTemplateTypeEnum.CODE]: "orange",
  [EvalTemplateTypeEnum.FACET]: "none",
} satisfies Record<
  EvalTemplateType,
  ComponentProps<typeof TemplatePreview>["hue"]
>;

type EvaluatorGalleryScorePreviewProps = {
  scores: ManagedTemplate["previewScores"];
  type: EvalTemplateType;
};

/** Sample `name: value` score chips on a mesh in the evaluator type's hue. */
export function EvaluatorGalleryScorePreview({
  scores,
  type,
}: EvaluatorGalleryScorePreviewProps) {
  const visibleScores = scores.slice(0, MAX_VISIBLE_SCORES);
  const hiddenCount = scores.length - visibleScores.length;

  return (
    <TemplatePreview hue={HUE[type]} hoverLabel="Use template">
      {visibleScores.map((score) => (
        <TemplatePreview.Chip
          key={score.name}
          label={score.name}
          value={score.value}
        />
      ))}
      {hiddenCount > 0 ? (
        <TemplatePreview.OverflowCount count={hiddenCount} />
      ) : null}
    </TemplatePreview>
  );
}
