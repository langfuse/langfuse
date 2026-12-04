import { useId } from "react";

import { InfoHint } from "@/src/components/design-system/InfoHint/InfoHint";
import { Switch } from "@/src/components/design-system/Switch/Switch";

type PolicyToggleRowProps = {
  label: string;
  description: string;
  tooltip?: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
};

export function PolicyToggleRow({
  label,
  description,
  tooltip,
  checked,
  onCheckedChange,
}: PolicyToggleRowProps) {
  const id = useId();
  const descriptionId = `${id}-description`;

  return (
    <div className="flex items-start gap-2.5">
      <Switch
        id={id}
        checked={checked}
        onCheckedChange={onCheckedChange}
        aria-describedby={descriptionId}
      />
      <div className="flex min-w-0 flex-col gap-0.5">
        <div className="flex items-center gap-1.5">
          <label
            htmlFor={id}
            className="text-foreground cursor-pointer text-sm leading-5"
          >
            {label}
          </label>
          {tooltip ? (
            <InfoHint label={`About ${label}`} content={tooltip} />
          ) : null}
        </div>
        <p
          id={descriptionId}
          className="text-muted-foreground text-xs leading-4"
        >
          {description}
        </p>
      </div>
    </div>
  );
}
