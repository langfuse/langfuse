import { useId, type Ref } from "react";
import { FormField } from "@/src/components/design-system/FormField/FormField";
import { Input } from "@/src/components/design-system/fields/Input/Input";
import { SelectInput } from "@/src/components/design-system/fields/SelectInput/SelectInput";
import { Textarea } from "@/src/components/design-system/fields/Textarea/Textarea";
import { SwitchInput } from "@/src/components/design-system/SwitchInput/SwitchInput";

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
    <FormField label={label} description={description}>
      {({ id, inputDescribedById }) => (
        <Input
          id={id}
          aria-describedby={inputDescribedById}
          value={value}
          placeholder={placeholder}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </FormField>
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
    <FormField label={label}>
      {({ id, inputDescribedById }) => (
        <Input
          id={id}
          type="number"
          aria-describedby={inputDescribedById}
          value={String(value)}
          min={min}
          max={max}
          onChange={(event) => {
            const next = Number(event.target.value);
            if (Number.isFinite(next))
              onChange(Math.min(max, Math.max(min, Math.round(next))));
          }}
        />
      )}
    </FormField>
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
    <FormField label={label} description={description}>
      {({ id, inputDescribedById }) => (
        <SelectInput<V>
          id={id}
          aria-describedby={inputDescribedById}
          value={value}
          placeholder="Select"
          options={[...options]}
          onValueChange={onChange}
        />
      )}
    </FormField>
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
    <SwitchInput
      id={id}
      description={label}
      checked={checked}
      onCheckedChange={onChange}
    />
  );
}

/** Column choices from the data a block reads, keeping a stale value visible. */
export function columnOptions(columns: string[], current?: string) {
  const all =
    current && !columns.includes(current) ? [current, ...columns] : columns;
  return all.map((column) => ({ value: column, label: column }));
}

export const Field = Object.assign(TextField, {
  Number: NumberField,
  Select: SelectField,
  TextArea: TextAreaField,
  Switch: SwitchField,
});
