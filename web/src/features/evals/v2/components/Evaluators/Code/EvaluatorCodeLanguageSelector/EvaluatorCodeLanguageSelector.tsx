import {
  EvalTemplateSourceCodeLanguageEnum,
  type EvalTemplateSourceCodeLanguage,
} from "@langfuse/shared";

import { SelectInput } from "@/src/components/design-system/fields/SelectInput/SelectInput";
import { sourceCodeLanguageLabel } from "@/src/features/evals/v2/fns/evaluators/sourceCodeLanguageLabel";

const LANGUAGE_OPTIONS = [
  EvalTemplateSourceCodeLanguageEnum.PYTHON,
  EvalTemplateSourceCodeLanguageEnum.TYPESCRIPT,
].map((value) => ({
  value,
  label: sourceCodeLanguageLabel(value),
}));

/** Selects the runtime language for a code evaluator. */
export function EvaluatorCodeLanguageSelector({
  value,
  onValueChange,
  disabled = false,
}: {
  value: EvalTemplateSourceCodeLanguage;
  onValueChange: (value: EvalTemplateSourceCodeLanguage) => void;
  disabled?: boolean;
}) {
  return (
    <SelectInput<EvalTemplateSourceCodeLanguage>
      aria-label="Code language"
      value={value}
      options={LANGUAGE_OPTIONS}
      onValueChange={onValueChange}
      disabled={disabled}
      placeholder="Select language"
    />
  );
}
