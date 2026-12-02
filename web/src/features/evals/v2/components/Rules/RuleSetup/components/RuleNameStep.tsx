import type { ComponentProps } from "react";

import { AIAssistedInput } from "@/src/components/ui/AIAssistedInput";
import { Stepper } from "@/src/components/design-system/Stepper/Stepper";
import { useRuleSetupStore } from "@/src/features/evals/v2/stores/RuleSetupStoreProvider";

export function RuleNameStep({
  nameAIAssistance,
  onOpenChange,
}: {
  nameAIAssistance: ComponentProps<typeof AIAssistedInput>["aiAssistance"];
  onOpenChange: (open: boolean) => void;
}) {
  const name = useRuleSetupStore((state) => state.name);
  const setName = useRuleSetupStore((state) => state.actions.setName);

  return (
    <Stepper
      number={3}
      title="Name rule"
      description="Choose a name that describes what this rule evaluates."
      onOpenChange={onOpenChange}
    >
      <div className="max-w-xl space-y-2">
        <label htmlFor="evaluation-rule-name" className="text-sm font-bold">
          Name
        </label>
        <AIAssistedInput
          id="evaluation-rule-name"
          value={name}
          maxLength={200}
          placeholder={
            nameAIAssistance.state === "generating"
              ? "Generating a name…"
              : "Rule name"
          }
          onChange={(event) => setName(event.target.value)}
          aiAssistance={nameAIAssistance}
        />
      </div>
    </Stepper>
  );
}
