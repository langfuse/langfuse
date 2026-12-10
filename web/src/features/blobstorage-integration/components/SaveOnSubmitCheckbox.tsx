import { Checkbox } from "@/src/components/design-system/Checkbox/Checkbox";

export function SaveOnSubmitCheckbox({
  id,
  label,
  description,
  checked,
  disabled,
  onCheckedChange,
}: {
  id: string;
  label: string;
  description?: string;
  checked: boolean;
  disabled?: boolean;
  onCheckedChange: (checked: boolean | "indeterminate") => void;
}) {
  return (
    <div className="flex items-start gap-2">
      <Checkbox
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={disabled ? undefined : onCheckedChange}
      />
      <label
        htmlFor={id}
        className={disabled ? "space-y-0.5" : "cursor-pointer space-y-0.5"}
      >
        <div className="text-sm leading-none font-bold">{label}</div>
        {description ? (
          <div className="text-muted-foreground text-xs">{description}</div>
        ) : null}
      </label>
    </div>
  );
}
