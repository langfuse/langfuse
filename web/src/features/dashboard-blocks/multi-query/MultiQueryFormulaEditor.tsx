import {
  type MultiQueryFormula,
  type MultiQueryTab,
} from "@langfuse/shared/dashboards";
import { EyeIcon, EyeOff, TrashIcon } from "@langfuse/icons";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { SelectInput } from "@/src/components/design-system/fields/SelectInput/SelectInput";
import { EditorFieldRow } from "./EditorFieldRow";
import { InlineNameField } from "./InlineNameField";
import { MultiQueryFormulaInput } from "./MultiQueryFormulaInput";

export function MultiQueryFormulaEditor({
  tab,
  formula,
  onChange,
  onRemove,
  track,
  validationMessage,
}: {
  tab: MultiQueryTab;
  formula: MultiQueryFormula;
  onChange: (formula: MultiQueryFormula) => void;
  onRemove: () => void;
  track: (action: string) => void;
  validationMessage?: string;
}) {
  return (
    <section className="flex min-w-0 flex-col gap-3 border-b pb-4">
      <div className="flex min-w-0 items-center gap-2">
        <div
          className={`flex min-w-0 flex-1 items-center ${formula.hidden ? "opacity-50" : ""}`}
        >
          <InlineNameField
            label="Formula name"
            placeholder="Formula"
            placeholderIsName
            value={formula.label}
            onChange={(label) => onChange({ ...formula, label })}
          />
        </div>
        <IconButton
          label={
            formula.hidden ? "Show formula on chart" : "Hide formula from chart"
          }
          icon={formula.hidden ? EyeOff : EyeIcon}
          size="sm"
          onClick={() => {
            onChange({ ...formula, hidden: !formula.hidden || undefined });
            track("multi_query_formula_visibility_changed");
          }}
        />
        <IconButton
          label="Remove formula"
          icon={TrashIcon}
          size="sm"
          onClick={onRemove}
        />
      </div>
      <EditorFieldRow label="Formula">
        <MultiQueryFormulaInput
          tab={tab}
          formula={formula}
          onChange={onChange}
          validationMessage={validationMessage}
          track={track}
        />
        <div className="w-28 shrink-0">
          <SelectInput
            aria-label="Formula format"
            placeholder="Number"
            value={formula.format}
            options={[
              { value: "number", label: "Number" },
              { value: "percent", label: "Percentage" },
            ]}
            onValueChange={(format) => {
              onChange({ ...formula, format });
              track("multi_query_formula_format_changed");
            }}
          />
        </div>
      </EditorFieldRow>
    </section>
  );
}
