"use client";

import * as React from "react";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import { ChevronDown } from "@langfuse/icons";
import { clsx } from "clsx";

import { useLayerContainer } from "@/src/context/LayerContext/useLayerContainer.pure";
import { InputControl } from "../internal/InputControl/InputControl.pure";
import { InputDropdown } from "../../internal/InputDropdown/InputDropdown.pure";

type CronPreset = {
  label: string;
  value: string;
};

const defaultCronPresets: readonly CronPreset[] = [
  { label: "Every hour", value: "0 * * * *" },
  { label: "Every 6 hours", value: "0 */6 * * *" },
  { label: "Daily at 09:00", value: "0 9 * * *" },
  { label: "Weekdays at 09:00", value: "0 9 * * 1-5" },
  { label: "Weekly on Monday at 09:00", value: "0 9 * * 1" },
  { label: "Monthly on the 1st at 09:00", value: "0 9 1 * *" },
];

type CronInputProps = {
  id?: string;
  name?: string;
  value: string;
  onValueChange: (value: string) => void;
  presets?: readonly CronPreset[];
  placeholder?: string;
  maxLength?: number;
  disabled?: boolean;
  required?: boolean;
  error?: boolean;
  /** Keeps the input and portaled preset dropdown out of session replay. */
  noCapture?: boolean;
  "aria-label"?: string;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean;
  onBlur?: () => void;
  ref?: React.Ref<HTMLInputElement>;
};

export function CronInput({
  id,
  name,
  value,
  onValueChange,
  presets = defaultCronPresets,
  placeholder = "e.g. 0 9 * * *",
  maxLength = 500,
  disabled = false,
  required = false,
  error = false,
  noCapture = false,
  "aria-label": ariaLabel,
  "aria-describedby": ariaDescribedBy,
  "aria-invalid": ariaInvalid,
  onBlur,
  ref,
}: CronInputProps) {
  const container = useLayerContainer("popover");
  const listId = React.useId();
  const controlRef = React.useRef<HTMLDivElement | null>(null);
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const optionRefs = React.useRef<Array<HTMLButtonElement | null>>([]);
  const [open, setOpen] = React.useState(false);
  const [activeIndex, setActiveIndex] = React.useState<number | null>(null);

  const setInputRef = (node: HTMLInputElement | null) => {
    inputRef.current = node;
    if (typeof ref === "function") {
      ref(node);
    } else if (ref) {
      ref.current = node;
    }
  };

  const normalizedValue = value.trim().replace(/\s+/g, " ");
  const selectedIndex = presets.findIndex(
    (preset) => preset.value === normalizedValue,
  );

  const openWithIndex = (index: number | null) => {
    setOpen(true);
    setActiveIndex(index);
    if (index !== null) {
      requestAnimationFrame(() => {
        optionRefs.current[index]?.scrollIntoView({ block: "nearest" });
      });
    }
  };

  const moveActiveIndex = (nextIndex: number) => {
    setActiveIndex(nextIndex);
    optionRefs.current[nextIndex]?.scrollIntoView({ block: "nearest" });
  };

  const selectPreset = (presetValue: string) => {
    onValueChange(presetValue);
    setOpen(false);
    setActiveIndex(null);
    inputRef.current?.focus();
  };

  return (
    <PopoverPrimitive.Root
      open={open && !disabled}
      onOpenChange={(nextOpen) => {
        if (disabled) return;
        setOpen(nextOpen);
        if (!nextOpen) {
          setActiveIndex(null);
        }
      }}
    >
      <PopoverPrimitive.Anchor asChild>
        <InputControl
          ref={controlRef}
          contentLayout="text"
          error={error}
          disabled={disabled}
          focused={open && !disabled}
          trailingAction={{
            label: "Choose cron preset",
            icon: ChevronDown,
            appearance: "inline",
            pressed: open && !disabled,
            onClick: () => {
              if (open) {
                setOpen(false);
                setActiveIndex(null);
              } else {
                openWithIndex(selectedIndex >= 0 ? selectedIndex : null);
              }
              inputRef.current?.focus();
            },
          }}
        >
          <input
            ref={setInputRef}
            id={id}
            name={name}
            type="text"
            autoComplete="off"
            spellCheck={false}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={open && !disabled}
            aria-controls={open && !disabled ? listId : undefined}
            aria-activedescendant={
              open && !disabled && activeIndex !== null
                ? `${listId}-option-${activeIndex}`
                : undefined
            }
            aria-label={ariaLabel}
            aria-describedby={ariaDescribedBy}
            aria-invalid={ariaInvalid ?? (error || undefined)}
            placeholder={placeholder}
            maxLength={maxLength}
            disabled={disabled}
            required={required}
            value={value}
            className={clsx("font-mono", noCapture && "ph-no-capture")}
            onChange={(event) => {
              setActiveIndex(null);
              onValueChange(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") {
                event.preventDefault();
                if (!open) {
                  openWithIndex(selectedIndex >= 0 ? selectedIndex : 0);
                } else if (presets.length > 0) {
                  moveActiveIndex(
                    activeIndex === null
                      ? 0
                      : (activeIndex + 1) % presets.length,
                  );
                }
              } else if (event.key === "ArrowUp") {
                event.preventDefault();
                if (!open) {
                  openWithIndex(
                    selectedIndex >= 0 ? selectedIndex : presets.length - 1,
                  );
                } else if (presets.length > 0) {
                  moveActiveIndex(
                    activeIndex === null
                      ? presets.length - 1
                      : (activeIndex - 1 + presets.length) % presets.length,
                  );
                }
              } else if (event.key === "Home" && open && presets.length > 0) {
                event.preventDefault();
                moveActiveIndex(0);
              } else if (event.key === "End" && open && presets.length > 0) {
                event.preventDefault();
                moveActiveIndex(presets.length - 1);
              } else if (
                event.key === "Enter" &&
                open &&
                activeIndex !== null &&
                presets[activeIndex]
              ) {
                event.preventDefault();
                selectPreset(presets[activeIndex].value);
              } else if (event.key === "Escape") {
                setOpen(false);
                setActiveIndex(null);
              }
            }}
            onBlur={() => {
              onBlur?.();
            }}
          />
        </InputControl>
      </PopoverPrimitive.Anchor>
      <PopoverPrimitive.Portal container={container}>
        <InputDropdown.Content width="popover-wide">
          <PopoverPrimitive.Content
            align="start"
            sideOffset={4}
            onOpenAutoFocus={(event) => {
              event.preventDefault();
            }}
            onInteractOutside={(event) => {
              if (
                controlRef.current &&
                event.target instanceof Node &&
                controlRef.current.contains(event.target)
              ) {
                event.preventDefault();
              }
            }}
          >
            <div className={clsx(noCapture && "ph-no-capture")}>
              <InputDropdown.Root>
                <div>
                  <InputDropdown.List>
                    <div
                      id={listId}
                      role="listbox"
                      aria-label={ariaLabel ?? "Cron schedule presets"}
                    >
                      {presets.map((preset, index) => {
                        const isSelected = normalizedValue === preset.value;
                        const isActive = index === activeIndex;
                        return (
                          <InputDropdown.Option
                            key={preset.value}
                            highlight="aria-selected"
                            checked={isSelected}
                          >
                            <button
                              ref={(node) => {
                                optionRefs.current[index] = node;
                              }}
                              id={`${listId}-option-${index}`}
                              type="button"
                              role="option"
                              aria-selected={isSelected}
                              className={clsx(
                                "text-left",
                                isActive && "bg-accent text-accent-foreground",
                              )}
                              onMouseEnter={() => {
                                setActiveIndex(index);
                              }}
                              onMouseDown={(event) => {
                                event.preventDefault();
                              }}
                              onClick={() => {
                                selectPreset(preset.value);
                              }}
                            >
                              <InputDropdown.SingleSelectOptionContent
                                label={preset.label}
                                secondaryLabel={preset.value}
                                title={`${preset.label} (${preset.value})`}
                                checked={isSelected}
                              />
                            </button>
                          </InputDropdown.Option>
                        );
                      })}
                    </div>
                  </InputDropdown.List>
                </div>
              </InputDropdown.Root>
            </div>
          </PopoverPrimitive.Content>
        </InputDropdown.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
