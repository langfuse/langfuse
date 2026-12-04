import { useId, type Ref, type ReactNode } from "react";
import { FormField } from "@/src/components/design-system/FormField/FormField";
import { Input } from "@/src/components/design-system/fields/Input/Input";
import { SelectInput } from "@/src/components/design-system/fields/SelectInput/SelectInput";
import { Textarea } from "@/src/components/design-system/fields/Textarea/Textarea";
import { Switch } from "@/src/components/design-system/Switch/Switch";
import { EditorFieldRow } from "@/src/features/dashboard-blocks/multi-query/EditorFieldRow";
import { readableMultiQueryField } from "@/src/features/dashboard-blocks/multi-query/multiQueryModel";

function FieldControl({
  label,
  description,
  children,
}: {
  label: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <EditorFieldRow label={label}>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        {children}
        {description ? (
          <p className="text-muted-foreground text-xs">{description}</p>
        ) : null}
      </div>
    </EditorFieldRow>
  );
}

function TextField({
  label,
  value,
  onChange,
  description,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  description?: string;
  placeholder?: string;
}) {
  return (
    <FieldControl label={label} description={description}>
      <Input
        aria-label={label}
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
      />
    </FieldControl>
  );
}

function NumberField({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
}) {
  return (
    <FieldControl label={label}>
      <Input
        aria-label={label}
        type="number"
        value={String(value)}
        min={min}
        max={max}
        onChange={(event) => {
          const next = Number(event.target.value);
          if (Number.isFinite(next))
            onChange(Math.min(max, Math.max(min, Math.round(next))));
        }}
      />
    </FieldControl>
  );
}

function SelectField<V extends string>({
  label,
  value,
  options,
  onChange,
  description,
}: {
  label: string;
  value: V;
  options: readonly { value: V; label: string }[];
  onChange: (value: V) => void;
  description?: string;
}) {
  return (
    <FieldControl label={label} description={description}>
      <SelectInput<V>
        noCapture
        aria-label={label}
        value={value}
        placeholder="Select"
        options={[...options]}
        search={{ placeholder: `Find ${label.toLowerCase()}` }}
        onValueChange={onChange}
      />
    </FieldControl>
  );
}

/** Uses the same searchable, clearable field as dashboard breakdowns. */
function BreakdownField({
  label,
  value,
  columns,
  onChange,
}: {
  label: string;
  value: string | undefined;
  columns: string[];
  onChange: (value: string | undefined) => void;
}) {
  return (
    <EditorFieldRow label={label}>
      <div className="w-50 max-w-full min-w-0">
        <SelectInput
          noCapture
          aria-label={label}
          value={value ?? ""}
          placeholder="None"
          options={columnOptions(columns, value)}
          search={{ placeholder: "Find a field" }}
          emptyMessage="No fields available"
          clearAction={{
            label: `Remove ${label.toLowerCase()}`,
            onClear: () => onChange(undefined),
          }}
          onValueChange={onChange}
        />
      </div>
    </EditorFieldRow>
  );
}

function TextAreaField({
  label,
  value,
  onChange,
  description,
  inputRef,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  description?: string;
  inputRef?: Ref<HTMLTextAreaElement>;
}) {
  return (
    <FormField label={label} description={description}>
      {() => (
        <Textarea
          ref={inputRef}
          aria-label={label}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </FormField>
  );
}

function SwitchField({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex min-h-8 items-center gap-2">
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
      <label
        htmlFor={id}
        className="text-muted-foreground cursor-pointer text-sm"
      >
        {label}
      </label>
    </div>
  );
}

/** Column choices preserve a saved field even before its source has loaded. */
export function columnOptions(columns: string[], current?: string) {
  const all =
    current && !columns.includes(current) ? [current, ...columns] : columns;
  return [...new Set(all)].map((column) => ({
    value: column,
    label: readableMultiQueryField(column),
  }));
}

export const Field = Object.assign(TextField, {
  Number: NumberField,
  Select: SelectField,
  Breakdown: BreakdownField,
  TextArea: TextAreaField,
  Switch: SwitchField,
});
