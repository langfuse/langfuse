import { type KeyboardEvent, useRef } from "react";

import { cn } from "@/src/utils/tailwind";

const STEPS: Record<string, number> = {
  ArrowRight: 1,
  ArrowDown: 1,
  ArrowLeft: -1,
  ArrowUp: -1,
};

type PermissionLevelPickerProps<T extends string> = {
  label: string;
  options: { value: T; label: string }[];
  /** null when no option matches, like a "set all" control over mixed picks. */
  value: T | null;
  onValueChange: (value: T) => void;
  disabled: boolean;
};

/** PermissionLevelPicker is a compact segmented radio group, e.g. None / Read / Write. */
export function PermissionLevelPicker<T extends string>({
  label,
  options,
  value,
  onValueChange,
  disabled,
}: PermissionLevelPickerProps<T>) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const selectedIndex = options.findIndex((o) => o.value === value);

  // Arrow keys move to the next option, wrapping around, and pick it.
  const onKeyDown = (event: KeyboardEvent, index: number) => {
    const step = STEPS[event.key];
    if (step === undefined) return;
    event.preventDefault();
    const next = (index + step + options.length) % options.length;
    onValueChange(options[next]!.value);
    refs.current[next]?.focus();
  };

  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="bg-muted inline-flex shrink-0 rounded-md p-0.5"
    >
      {options.map((option, index) => {
        const checked = option.value === value;
        const focusable = checked || (selectedIndex < 0 && index === 0);
        return (
          <button
            key={option.value}
            ref={(el) => {
              refs.current[index] = el;
            }}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={focusable ? 0 : -1}
            disabled={disabled}
            onClick={() => onValueChange(option.value)}
            onKeyDown={(event) => onKeyDown(event, index)}
            className={cn(
              "focus-visible:ring-ring h-6 rounded-[5px] px-2 text-xs disabled:cursor-not-allowed whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:outline-hidden disabled:opacity-40",
              checked && "bg-background ring-border font-bold shadow-sm ring-1",
              // A selected write stands out in amber.
              checked &&
                (option.value === "write"
                  ? "text-dark-yellow"
                  : "text-foreground"),
              !checked && "text-muted-foreground hover:text-foreground",
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
