"use client";

import { useId } from "react";
import * as RadioGroupPrimitive from "@radix-ui/react-radio-group";
import { type IconComponent } from "@langfuse/icons";
import { cva } from "class-variance-authority";
import { clsx } from "clsx";
import { RadioGroup } from "../RadioGroup/RadioGroup.pure";

const radioCardGroupVariants = cva("flex gap-2", {
  variants: {
    orientation: {
      horizontal: "",
      vertical: "flex-col",
    },
  },
});

export function RadioCardGroup<TValue extends string>({
  options,
  value,
  onValueChange,
  orientation = "horizontal",
  ...props
}: {
  id?: string;
  "aria-label": string;
  "aria-describedby"?: string;
  options: readonly {
    value: TValue;
    label: string;
    description?: string;
    icon?: IconComponent;
    disabled?: boolean;
  }[];
  /** `null` while nothing is picked yet. */
  value: TValue | null;
  onValueChange: (value: TValue) => void;
  /** "vertical" stacks the cards, for more options than fit in a row. */
  orientation?: "horizontal" | "vertical";
}) {
  const groupId = useId();

  return (
    <RadioGroupPrimitive.Root
      {...props}
      className={radioCardGroupVariants({ orientation })}
      orientation={orientation}
      value={value ?? ""}
      onValueChange={(nextValue) => {
        const option = options.find(
          (option) => option.value === nextValue && !option.disabled,
        );
        if (option) onValueChange(option.value);
      }}
    >
      {options.map((option, index) => {
        const Icon = option.icon;
        const hasRichContent = Boolean(option.description || Icon);
        return (
          <label
            key={option.value}
            htmlFor={`${groupId}-${index}`}
            className={clsx(
              "has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-primary/5 flex min-w-0 flex-1 rounded-md border p-3 text-sm transition-colors",
              hasRichContent ? "items-start gap-3" : "items-center gap-2",
              option.disabled
                ? "cursor-not-allowed opacity-50"
                : "hover:bg-accent cursor-pointer",
            )}
          >
            {hasRichContent ? (
              <>
                {Icon ? (
                  <span className="bg-muted mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md">
                    <Icon size="base" color="muted" aria-hidden="true" />
                  </span>
                ) : null}
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="font-bold">{option.label}</span>
                  {option.description ? (
                    <span className="text-muted-foreground text-xs">
                      {option.description}
                    </span>
                  ) : null}
                </span>
                <span className="mt-1 shrink-0">
                  <RadioGroup.Item
                    id={`${groupId}-${index}`}
                    value={option.value}
                    disabled={option.disabled}
                  />
                </span>
              </>
            ) : (
              <>
                <RadioGroup.Item
                  id={`${groupId}-${index}`}
                  value={option.value}
                  disabled={option.disabled}
                />
                {option.label}
              </>
            )}
          </label>
        );
      })}
    </RadioGroupPrimitive.Root>
  );
}
