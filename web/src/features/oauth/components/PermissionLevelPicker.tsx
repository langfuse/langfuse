import { type KeyboardEvent, useRef } from "react";

import { cn } from "@/src/utils/tailwind";

const STEPS: Record<string, number> = {
  ArrowRight: 1,
  ArrowDown: 1,
  ArrowLeft: -1,
  ArrowUp: -1,
};

/** Selected text color per level: writes stand out in amber. Other values look like "read". */
const LEVEL_STYLES: Record<string, string> = {
  none: "text-foreground",
  read: "text-foreground",
  allow: "text-foreground",
  write: "text-dark-yellow",
};

type Option<T extends string> = { value: T; label: string; disabled?: boolean };

type PermissionLevelPickerProps<T extends string> = {
  label: string;
  options: Option<T>[];
  /** null when no option matches, like a "set all" control over mixed picks. */
  value: T | null;
  onValueChange: (value: T) => void;
  disabled?: boolean;
};

/** PermissionLevelPicker is a compact segmented radio group, e.g. No access / Read / Write. */
export function PermissionLevelPicker<T extends string>({
  label,
  options,
  value,
  onValueChange,
  disabled,
}: PermissionLevelPickerProps<T>) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const selectedIndex = options.findIndex((o) => o.value === value);

  const onKeyDown = (event: KeyboardEvent, index: number) => {
    const step = STEPS[event.key] ?? 0;
    if (step === 0) return;
    event.preventDefault();
    // Move to the next enabled option, wrapping around.
    for (let offset = 1; offset < options.length; offset++) {
      const next =
        (index + step * offset + options.length * offset) % options.length;
      const option = options[next];
      if (option && !option.disabled) {
        onValueChange(option.value);
        refs.current[next]?.focus();
        return;
      }
    }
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
            disabled={disabled || option.disabled}
            onClick={() => onValueChange(option.value)}
            onKeyDown={(event) => onKeyDown(event, index)}
            className={cn(
              "focus-visible:ring-ring h-6 rounded-[5px] px-2 text-xs disabled:cursor-not-allowed whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:outline-hidden disabled:opacity-40",
              checked && "bg-background ring-border font-bold shadow-sm ring-1",
              checked && (LEVEL_STYLES[option.value] ?? LEVEL_STYLES.read),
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
