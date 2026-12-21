"use client";

import * as React from "react";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import { Clock } from "@langfuse/icons";
import { clsx } from "clsx";

import { useLayerContainer } from "@/src/context/LayerContext/useLayerContainer.pure";
import { InputControl } from "../internal/InputControl/InputControl.pure";
import { InputDropdown } from "../../internal/InputDropdown/InputDropdown.pure";
import { buildTimeOptions } from "./fns/buildTimeOptions.pure";
import { parseTimeInput } from "./fns/parseTimeInput.pure";

type TimeInputProps = {
  id?: string;
  name?: string;
  value: string;
  onValueChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  error?: boolean;
  /** Interval in minutes between options in the dropdown picker. Defaults to 30. */
  stepMinutes?: 15 | 30 | 60;
  /** Keeps the input and portaled dropdown out of session replay. */
  noCapture?: boolean;
  "aria-label"?: string;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean;
  onBlur?: () => void;
  ref?: React.Ref<HTMLInputElement>;
};

export function TimeInput({
  id,
  name,
  value,
  onValueChange,
  placeholder = "HH:mm",
  disabled = false,
  required = false,
  error = false,
  stepMinutes = 30,
  noCapture = false,
  "aria-label": ariaLabel,
  "aria-describedby": ariaDescribedBy,
  "aria-invalid": ariaInvalid,
  onBlur,
  ref,
}: TimeInputProps) {
  const container = useLayerContainer("popover");
  const listId = React.useId();
  const controlRef = React.useRef<HTMLDivElement | null>(null);
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const [open, setOpen] = React.useState(false);
  const [draft, setDraft] = React.useState<string | null>(null);

  const options = React.useMemo(
    () => buildTimeOptions(stepMinutes),
    [stepMinutes],
  );
  const displayValue = draft ?? value;

  const setInputRef = (node: HTMLInputElement | null) => {
    inputRef.current = node;
    if (typeof ref === "function") {
      ref(node);
    } else if (ref) {
      ref.current = node;
    }
  };

  const commitDraft = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      if (!required) {
        onValueChange("");
      }
      setDraft(null);
      return;
    }
    const parsed = parseTimeInput(trimmed);
    if (parsed) {
      onValueChange(parsed);
    }
    setDraft(null);
  };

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
            label: "Choose time",
            icon: Clock,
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
            inputMode="numeric"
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
            disabled={disabled}
            required={required}
            value={displayValue}
            className={clsx("tabular-nums", noCapture && "ph-no-capture")}
            onChange={(event) => {
              const next = event.target.value;
              setDraft(next);
              if (/^\d{2}:\d{2}$/.test(next.trim())) {
                const parsed = parseTimeInput(next);
                if (parsed) {
                  onValueChange(parsed);
                }
              }
            }}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown" && !open) {
                event.preventDefault();
                setOpen(true);
              } else if (event.key === "Enter") {
                if (draft !== null) {
                  commitDraft(draft);
                }
                setOpen(false);
              } else if (event.key === "Escape") {
                setDraft(null);
                setOpen(false);
              }
            }}
            onBlur={() => {
              if (draft !== null) {
                commitDraft(draft);
              }
              onBlur?.();
            }}
          />
        </InputControl>
      </PopoverPrimitive.Anchor>
      <PopoverPrimitive.Portal container={container}>
        <InputDropdown.Content width="popover-trigger">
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
                      aria-label={ariaLabel ?? "Time options"}
                    >
                      {options.map((option) => {
                        const isSelected = option === value;
                        return (
                          <InputDropdown.Option
                            key={option}
                            highlight="aria-selected"
                            checked={isSelected}
                          >
                            <button
                              type="button"
                              role="option"
                              aria-selected={isSelected}
                              className="text-left tabular-nums"
                              onMouseDown={(event) => {
                                event.preventDefault();
                              }}
                              onClick={() => {
                                onValueChange(option);
                                setDraft(null);
                                setOpen(false);
                                inputRef.current?.focus();
                              }}
                            >
                              <InputDropdown.SingleSelectOptionContent
                                label={option}
                                title={option}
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
