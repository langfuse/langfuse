import type { ComponentProps } from "react";

import { AIAssistedInput } from "@/src/components/ui/AIAssistedInput";
import { Label } from "@/src/components/ui/label";
import { InfoTooltip } from "@/src/components/design-system/InfoTooltip/InfoTooltip";
import { Stepper } from "@/src/components/design-system/Stepper/Stepper";

export function NameStep({
  step,
  variant,
  open,
  onOpenChange,
  name,
  onNameChange,
  description,
  onDescriptionChange,
  nameAIAssistance,
  descriptionAIAssistance,
}: {
  step: number;
  variant: "default" | "decisionModel";
  open: boolean;
  onOpenChange: (open: boolean) => void;
  name: string;
  onNameChange: (name: string) => void;
  description: string;
  onDescriptionChange: (description: string) => void;
  nameAIAssistance: ComponentProps<typeof AIAssistedInput>["aiAssistance"];
  descriptionAIAssistance: ComponentProps<
    typeof AIAssistedInput
  >["aiAssistance"];
}) {
  return (
    <Stepper
      number={step}
      size="md"
      title="Name evaluator"
      open={open}
      onOpenChange={onOpenChange}
    >
      <div className="grid grid-cols-1 gap-4 pt-2 md:grid-cols-2">
        <div className="space-y-2">
          <Label
            htmlFor="evaluator-name"
            className="text-muted-foreground flex items-center gap-1.5"
          >
            Name
            {variant === "default" ? (
              <InfoTooltip
                label="About evaluator names"
                content={
                  <>
                    The evaluator name is also used as the score name for the
                    scores it produces.
                  </>
                }
              />
            ) : null}
          </Label>
          <AIAssistedInput
            id="evaluator-name"
            value={name}
            onChange={(event) => onNameChange(event.target.value)}
            placeholder={
              nameAIAssistance.state === "generating"
                ? "Generating a name…"
                : "Evaluator name"
            }
            aiAssistance={nameAIAssistance}
          />
        </div>
        <div className="space-y-2">
          <Label
            htmlFor="evaluator-description"
            className="text-muted-foreground flex items-center gap-1"
          >
            Description
            <span className="text-muted-foreground font-normal">
              (optional)
            </span>
          </Label>
          <AIAssistedInput
            id="evaluator-description"
            value={description}
            onChange={(event) => onDescriptionChange(event.target.value)}
            placeholder={
              descriptionAIAssistance.state === "generating"
                ? "Generating a description…"
                : "Describe what this evaluator measures"
            }
            fieldName="description"
            aiAssistance={descriptionAIAssistance}
          />
        </div>
      </div>
    </Stepper>
  );
}
