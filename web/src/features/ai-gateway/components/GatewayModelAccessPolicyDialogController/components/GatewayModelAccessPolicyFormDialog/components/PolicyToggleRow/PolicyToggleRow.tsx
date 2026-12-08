import {
  useId,
  type ComponentPropsWithoutRef,
  type ReactNode,
  type Ref,
} from "react";

import { InfoHint } from "@/src/components/design-system/InfoHint/InfoHint";
import { Switch } from "@/src/components/design-system/Switch/Switch";

type PolicyToggleRowProps = Pick<
  ComponentPropsWithoutRef<typeof Switch>,
  "aria-invalid" | "name" | "onBlur"
> & {
  label: string;
  description: string;
  tooltip?: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  children?: ReactNode;
  ref?: Ref<HTMLButtonElement>;
};

export function PolicyToggleRow({
  label,
  description,
  tooltip,
  checked,
  onCheckedChange,
  children,
  name,
  onBlur,
  ref,
  "aria-invalid": ariaInvalid,
}: PolicyToggleRowProps) {
  const id = useId();
  const descriptionId = `${id}-description`;

  return (
    <div className="flex items-start gap-2.5">
      <Switch
        id={id}
        ref={ref}
        name={name}
        checked={checked}
        onBlur={onBlur}
        onCheckedChange={onCheckedChange}
        aria-describedby={descriptionId}
        aria-invalid={ariaInvalid}
      />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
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
        {children ? <div className="mt-2">{children}</div> : null}
      </div>
    </div>
  );
}
