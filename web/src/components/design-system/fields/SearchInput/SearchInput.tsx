"use client";

import * as React from "react";
import { Search, X } from "@langfuse/icons";
import { DropdownIndicator } from "@/src/components/design-system/DropdownIndicator/DropdownIndicator";
import { cva, type VariantProps } from "class-variance-authority";

import {
  DropdownMenu,
  type DropdownMenuItemDefinition,
} from "@/src/components/design-system/DropdownMenu/DropdownMenu";

const searchInputVariants = cva(
  "border-input bg-background flex w-full min-w-0 items-stretch overflow-hidden rounded-md border focus-within:border-foreground/40 focus-within:ring-foreground/10 focus-within:ring-3",
  {
    variants: {
      size: {
        default: "h-8",
        large: "h-9",
      },
    },
    defaultVariants: {
      size: "default",
    },
  },
);

/** The square actions pinned to either end of the field. */
const edgeActionClassName =
  "text-foreground-tertiary hover:bg-accent hover:text-accent-foreground flex aspect-square shrink-0 items-center justify-center disabled:cursor-not-allowed disabled:opacity-50";

function commitsImeComposition(event: {
  isComposing: boolean;
  keyCode?: number;
}) {
  // Safari reports the Enter that confirms an IME composition with
  // isComposing already false and keyCode 229.
  return event.isComposing || event.keyCode === 229;
}

type SearchInputProps = {
  value: string;
  onChange: (value: string) => void;
  onSubmit: (value: string) => void;
  placeholder: string;
  "aria-label"?: string;
  disabled?: boolean;
  autoFocus?: boolean;
  onBlur?: (value: string) => void;
  dropdown?: {
    label: React.ReactNode;
    labelAccessory?: React.ReactNode;
    items: DropdownMenuItemDefinition[];
  };
} & VariantProps<typeof searchInputVariants>;

export const SearchInput = React.forwardRef<HTMLInputElement, SearchInputProps>(
  (
    {
      value,
      onChange,
      onSubmit,
      placeholder,
      "aria-label": ariaLabel,
      disabled = false,
      autoFocus = false,
      onBlur,
      size = "default",
      dropdown,
    },
    ref,
  ) => {
    const inputRef = React.useRef<HTMLInputElement>(null);
    React.useImperativeHandle(ref, () => inputRef.current as HTMLInputElement);

    return (
      <div className={searchInputVariants({ size })}>
        <button
          type="button"
          aria-label="Search"
          disabled={disabled}
          onClick={() => onSubmit(value)}
          className={edgeActionClassName}
        >
          <Search size="base" aria-hidden />
        </button>
        <input
          ref={inputRef}
          type="search"
          data-1p-ignore
          value={value}
          placeholder={placeholder}
          aria-label={ariaLabel}
          disabled={disabled}
          autoFocus={autoFocus}
          onChange={(event) => onChange(event.currentTarget.value)}
          onBlur={() => onBlur?.(value)}
          onKeyDown={(event) => {
            if (commitsImeComposition(event.nativeEvent)) return;
            if (event.key === "Enter") {
              onSubmit(value);
            }
            // A typed query takes the first Escape, so handlers around the
            // field only see the key once it is empty. Layers that dismiss
            // from a document capture listener still close on that keystroke.
            if (event.key === "Escape" && value !== "") {
              event.preventDefault();
              event.stopPropagation();
              onChange("");
            }
          }}
          className="placeholder:text-muted-foreground disabled:bg-muted/50 min-w-0 flex-1 appearance-none border-0 bg-transparent py-1 pr-2 pl-0 font-mono text-xs shadow-none outline-hidden focus:border-0 focus:shadow-none focus:ring-0 focus:ring-offset-0 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 [&::-webkit-search-cancel-button]:hidden"
        />
        {value !== "" && (
          <button
            type="button"
            aria-label="Clear search"
            disabled={disabled}
            // Not a tab stop, matching the native control it replaces.
            tabIndex={-1}
            // Prevent the input from blurring (and firing onBlur) when this
            // button is pressed. Without this, on mobile filter sheets the
            // onBlur handler submits the stale draft value before the click
            // handler can clear it.
            onMouseDown={(e) => e.preventDefault()}
            // The button unmounts as soon as the value clears, so hand focus to
            // the field rather than letting it fall to the document.
            onClick={() => {
              onChange("");
              inputRef.current?.focus();
            }}
            className={edgeActionClassName}
          >
            <X size="base" aria-hidden />
          </button>
        )}
        {dropdown && (
          <DropdownMenu
            disabled={disabled}
            items={dropdown.items}
            placement="bottom-end"
          >
            {({ getTriggerProps }) => (
              <button
                {...getTriggerProps()}
                type="button"
                disabled={disabled}
                className="hover:bg-accent hover:text-accent-foreground flex w-30 shrink-0 items-center justify-between gap-1 px-3 py-1 text-sm disabled:cursor-not-allowed disabled:opacity-50"
              >
                <span className="flex min-w-0 items-center gap-1">
                  <span
                    className="truncate"
                    title={
                      typeof dropdown.label === "string"
                        ? dropdown.label
                        : undefined
                    }
                  >
                    {dropdown.label}
                  </span>
                  {dropdown.labelAccessory}
                </span>
                <DropdownIndicator />
              </button>
            )}
          </DropdownMenu>
        )}
      </div>
    );
  },
);

SearchInput.displayName = "SearchInput";
