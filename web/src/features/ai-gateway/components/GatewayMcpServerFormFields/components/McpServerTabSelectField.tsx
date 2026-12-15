import { FormField } from "@/src/components/design-system/FormField/FormField";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";

export function McpServerTabSelectField({
  label,
  ariaLabel,
  value,
  options,
  disabled,
  onChange,
}: {
  label: string;
  ariaLabel: string;
  value: string;
  options: ReadonlyArray<{
    value: string;
    label: string;
    description?: string;
  }>;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <FormField
      label={label}
      description={options.find((o) => o.value === value)?.description}
    >
      {({ id, inputDescribedById }) => (
        <div id={id} aria-describedby={inputDescribedById}>
          <Tabs value={value} activationMode="manual" onValueChange={onChange}>
            <Tabs.List variant="inset" size="md" aria-label={ariaLabel}>
              {options.map((option) => (
                <Tabs.Trigger
                  key={option.value}
                  value={option.value}
                  label={option.label}
                  disabled={disabled}
                />
              ))}
            </Tabs.List>
          </Tabs>
        </div>
      )}
    </FormField>
  );
}
