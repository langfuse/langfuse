import type { ComponentProps } from "react";
import { Loader2, Sparkles } from "@langfuse/icons";

import { Button } from "@/src/components/ui/button";
import { Input } from "@/src/components/ui/input";
import textShimmerStyles from "@/src/components/ui/text-shimmer.module.css";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";
import { AiFeaturesOffHint } from "@/src/features/ai-features/components/AiFeaturesOffHint";
import { cn } from "@/src/utils/tailwind";

type AIAssistedInputProps = Pick<
  ComponentProps<typeof Input>,
  "disabled" | "id" | "maxLength" | "onChange" | "placeholder" | "value"
> & {
  fieldName?: string;
  aiAssistance:
    | { state: "unavailable" }
    | { state: "aiFeaturesOff"; organizationId: string | undefined }
    | { state: "idle"; onGenerate: () => void }
    | { state: "generating" };
};

export function AIAssistedInput({
  aiAssistance,
  disabled,
  fieldName = "name",
  placeholder,
  value,
  ...inputProps
}: AIAssistedInputProps) {
  // A read-only field offers no way to enable AI features.
  const hasButton =
    aiAssistance.state === "idle" ||
    aiAssistance.state === "generating" ||
    (aiAssistance.state === "aiFeaturesOff" && !disabled);
  const isGenerating = aiAssistance.state === "generating";
  const generateLabel = value
    ? `Regenerate ${fieldName} with AI`
    : `Generate ${fieldName} with AI`;

  return (
    <div className="relative">
      <Input
        {...inputProps}
        value={value}
        placeholder={isGenerating ? "" : placeholder}
        disabled={disabled || isGenerating}
        aria-busy={isGenerating}
        className={cn(
          hasButton && "pr-9",
          isGenerating && "border-primary/60 animate-pulse text-transparent",
        )}
      />
      {isGenerating ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 right-9 left-0 flex items-center overflow-hidden px-2 text-sm whitespace-nowrap"
        >
          <span className={textShimmerStyles.textShimmer}>
            Generating {fieldName}…
          </span>
        </span>
      ) : null}
      {aiAssistance.state === "aiFeaturesOff" && !disabled ? (
        <span className="absolute top-1 right-1 flex">
          <AiFeaturesOffHint
            organizationId={aiAssistance.organizationId}
            entryPoint="ai_suggestion"
            requirement="AI suggestions require AI features to be enabled for this organization."
            label={generateLabel}
          >
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              className="text-muted-foreground"
              aria-label={generateLabel}
              disabled
            >
              <Sparkles size="sm" color="default" />
            </Button>
          </AiFeaturesOffHint>
        </span>
      ) : null}
      {aiAssistance.state === "idle" || aiAssistance.state === "generating" ? (
        <Tooltip
          label={isGenerating ? `Generating ${fieldName}…` : generateLabel}
        >
          {({ getTriggerProps }) => (
            <Button
              {...getTriggerProps()}
              type="button"
              variant="ghost"
              size="icon-xs"
              className="text-muted-foreground hover:text-foreground absolute top-1 right-1"
              aria-label={isGenerating ? "Generating name" : generateLabel}
              disabled={isGenerating || disabled}
              onClick={
                aiAssistance.state === "idle"
                  ? aiAssistance.onGenerate
                  : undefined
              }
            >
              {isGenerating ? (
                <Loader2
                  size="sm"
                  color="default"
                  __rawClassName="animate-spin"
                />
              ) : (
                <Sparkles size="sm" color="default" />
              )}
            </Button>
          )}
        </Tooltip>
      ) : null}
    </div>
  );
}
