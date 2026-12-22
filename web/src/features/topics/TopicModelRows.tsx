import { useState } from "react";
import { ChevronDown, Info } from "@langfuse/icons";
import {
  TOPICS_MAX_EMBEDDING_DIMENSIONS,
  TOPICS_MIN_EMBEDDING_DIMENSIONS,
  type TopicsModelSlotName,
} from "@langfuse/shared/topics";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Input } from "@/src/components/design-system/fields/Input/Input";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";
import { PopoverTrigger } from "@/src/components/ui/popover";
import { JudgeModelPicker } from "@/src/features/evals/v2/components/Evaluators/JudgeModelPicker/JudgeModelPicker";
import { type JudgeModel } from "@/src/features/evals/v2/judgeModel";
import { isRecommendedTopicModel } from "./topic-setup-flow";

export const TOPIC_MODEL_ROWS = [
  {
    slot: "summary",
    label: "Summaries",
    hint: "Reads each finished trace and writes one summary per facet. It runs once per trace, so choose a fast, cost-efficient model such as GPT-6 Luna or Claude Haiku 5.5.",
  },
  {
    slot: "embedding",
    label: "Embeddings",
    hint: "Embeddings turn each summary into a vector, so similar summaries group into topics. The model and dimensions are fixed once the first summaries are embedded, because vectors from different models can't be compared.",
  },
  {
    slot: "clustering",
    label: "Grouping",
    hint: "Names and describes each topic. Runs when topics change (usually once a day), so a stronger model such as GPT-6.1 Terra or Claude Sonnet 5.5 gives clear names & descriptions.",
  },
] as const satisfies ReadonlyArray<{
  slot: TopicsModelSlotName;
  label: string;
  hint: string;
}>;

/** One row per Topics model slot, each marking a recommended pick. */
export function TopicModelRows({
  disabled,
  embeddingDimensions,
  models,
  onConfigureProviders,
  onSelect,
  providerGroups,
}: {
  disabled: boolean;
  /** Adds a size field to the embeddings row. */
  embeddingDimensions?: { value: string; onChange: (value: string) => void };
  models: Record<TopicsModelSlotName, JudgeModel | null>;
  onConfigureProviders: () => void;
  onSelect: (slot: TopicsModelSlotName, model: JudgeModel) => void;
  providerGroups: Record<TopicsModelSlotName, Array<[string, string[]]>>;
}) {
  return (
    <div className="divide-y rounded-md border">
      {TOPIC_MODEL_ROWS.map((row) => {
        const model = models[row.slot];
        return (
          <ModelRow
            key={row.slot}
            label={row.label}
            hint={row.hint}
            model={model}
            recommended={
              model ? isRecommendedTopicModel(row.slot, model.model) : false
            }
            disabled={disabled}
            providerGroups={providerGroups[row.slot]}
            onConfigureProviders={onConfigureProviders}
            onSelect={(selected) => onSelect(row.slot, selected)}
            dimensions={
              row.slot === "embedding" ? embeddingDimensions : undefined
            }
          />
        );
      })}
    </div>
  );
}

function ModelRow({
  dimensions,
  disabled,
  hint,
  label,
  model,
  onConfigureProviders,
  onSelect,
  providerGroups,
  recommended,
}: {
  dimensions?: { value: string; onChange: (value: string) => void };
  disabled: boolean;
  hint: string;
  label: string;
  model: JudgeModel | null;
  onConfigureProviders: () => void;
  onSelect: (model: JudgeModel) => void;
  providerGroups: Array<[string, string[]]>;
  recommended: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="grid gap-1 px-3 py-2 sm:grid-cols-[112px_minmax(0,1fr)] sm:items-center sm:gap-2 sm:py-1.5 sm:pr-1.5">
      <span className="flex items-center gap-1.5 text-sm">
        {label}
        <Tooltip label={hint}>
          {({ getTriggerProps }) => (
            <button
              type="button"
              {...getTriggerProps()}
              aria-label={`About ${label}`}
            >
              <Info aria-hidden size="sm" color="muted" />
            </button>
          )}
        </Tooltip>
      </span>
      <div className="flex min-w-0 items-center gap-2">
        <JudgeModelPicker
          purpose="decision"
          open={open && !disabled}
          onOpenChange={setOpen}
          providerGroups={providerGroups}
          selectedModel={model}
          onSelect={onSelect}
          onConfigureProviders={onConfigureProviders}
        >
          <PopoverTrigger asChild>
            <button
              type="button"
              disabled={disabled}
              aria-label={`${label} model`}
              title={model ? `${model.provider} / ${model.model}` : undefined}
              className="hover:bg-muted data-[state=open]:bg-muted flex h-8 min-w-0 flex-1 items-center justify-between gap-2 rounded-sm px-2.5 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <span className="flex min-w-0 items-center gap-2">
                <span
                  title={model?.model}
                  className={
                    model
                      ? "truncate font-mono text-xs"
                      : "text-muted-foreground truncate text-sm"
                  }
                >
                  {model?.model ?? "Select a model"}
                </span>
                {recommended ? (
                  <Badge text="Recommended" color="success" size="sm" />
                ) : null}
              </span>
              <ChevronDown
                size="base"
                __rawClassName="text-muted-foreground shrink-0"
              />
            </button>
          </PopoverTrigger>
        </JudgeModelPicker>
        {dimensions ? (
          <div className="w-20 shrink-0">
            <Input
              aria-label="Embedding dimensions"
              type="number"
              inputMode="numeric"
              // No native bounds: the form schema shows its errors inline.
              step="any"
              disabled={disabled}
              value={dimensions.value}
              onChange={(event) => dimensions.onChange(event.target.value)}
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}
