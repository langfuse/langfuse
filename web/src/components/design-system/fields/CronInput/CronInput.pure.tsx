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
  const [open, setOpen] = React.useState(false);

  const setInputRef = (node: HTMLInputElement | null) => {
    inputRef.current = node;
    if (typeof ref === "function") {
      ref(node);
    } else if (ref) {
      ref.current = node;
    }
  };

  const normalizedValue = value.trim().replace(/\s+/g, " ");

  return (
    <PopoverPrimitive.Root
      open={open && !disabled}
      onOpenChange={(nextOpen) => {
        if (disabled) return;
        setOpen(nextOpen);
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
              setOpen((previous) => !previous);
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
              onValueChange(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown" && !open) {
                event.preventDefault();
                setOpen(true);
              } else if (event.key === "Escape") {
                setOpen(false);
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
                      {presets.map((preset) => {
                        const isSelected = normalizedValue === preset.value;
                        return (
                          <InputDropdown.Option
                            key={preset.value}
                            highlight="aria-selected"
                            checked={isSelected}
                          >
                            <button
                              type="button"
                              role="option"
                              aria-selected={isSelected}
                              className="text-left"
                              onMouseDown={(event) => {
                                event.preventDefault();
                              }}
                              onClick={() => {
                                onValueChange(preset.value);
                                setOpen(false);
                                inputRef.current?.focus();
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
