"use client";

import {
  useId,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type Ref,
} from "react";
import { Command as CommandPrimitive } from "cmdk";
import { LoaderCircle, type IconComponent } from "@langfuse/icons";

import { AsyncAutocompleteChip } from "@/src/components/AsyncAutocompleteInput/components/AsyncAutocompleteChip/AsyncAutocompleteChip";
import { AsyncAutocompleteOptionItem } from "@/src/components/AsyncAutocompleteInput/components/AsyncAutocompleteOptionItem/AsyncAutocompleteOptionItem";
import type { AsyncAutocompleteOption } from "@/src/components/AsyncAutocompleteInput/types/asyncAutocompleteOption";
import { Banner } from "@/src/components/design-system/Banner/Banner";
import { DropdownIndicator } from "@/src/components/design-system/DropdownIndicator/DropdownIndicator";
import { Tag } from "@/src/components/design-system/Tag/Tag";
import { Command, CommandList } from "@/src/components/ui/command";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from "@/src/components/ui/popover";
import { stopScrollPropagation } from "@/src/hooks/stopScrollPropagation";
import { cn } from "@/src/utils/tailwind";

export type { AsyncAutocompleteOption } from "@/src/components/AsyncAutocompleteInput/types/asyncAutocompleteOption";

export type AsyncAutocompleteNotice = {
  variant: "neutral" | "info" | "success" | "warning" | "error";
  title?: string;
  description: string;
};

export type AsyncAutocompleteInputProps<V extends string = string> = {
  /** The selected options, kept with their labels while the list shows others. */
  value: AsyncAutocompleteOption<V>[];
  options: AsyncAutocompleteOption<V>[];
  onValueChange: (newValue: AsyncAutocompleteOption<V>[]) => void;
  /**
   * Optional custom selection handler when toggling an option has special
   * semantics (e.g. mutually exclusive options or sentinel rows). Defaults to
   * toggling the option in `value`.
   */
  onOptionSelect?: (option: AsyncAutocompleteOption<V>) => void;
  placeholder: string;
  /** Caller-owned search query; options are rendered without filtering. */
  search: {
    value: string;
    onValueChange: (value: string) => void;
  };
  emptyMessage: string;
  error?: boolean;
  id?: string;
  name?: string;
  "aria-label"?: string;
  "aria-describedby"?: string;
  loading?: { message: string };
  /** Fallback chip rendered when `value` is empty (e.g. "All enabled models"). */
  emptyTag?: {
    label: string;
    icon?: IconComponent;
    onRemove?: () => void;
  };
  /** Optional notice banner rendered above options inside the dropdown popover. */
  notice?: AsyncAutocompleteNotice;
  /** Enables clicking or pressing Enter on a chip to edit it inline. */
  onEditItem?: (item: AsyncAutocompleteOption<V>) => void;
  onBlur?: (query: string) => void;
  inputRef?: Ref<HTMLInputElement>;
};

/**
 * Search and selection are caller-owned; options are rendered without filtering.
 * Mirrors `ControlledMultiSelectTagInput` with an inline text input for autocomplete.
 */
export function AsyncAutocompleteInput<V extends string = string>({
  value: selected,
  options,
  onValueChange,
  onOptionSelect,
  placeholder,
  search,
  emptyMessage,
  error = false,
  id,
  name,
  "aria-label": ariaLabel,
  "aria-describedby": ariaDescribedBy,
  loading,
  emptyTag,
  notice,
  onEditItem,
  onBlur,
  inputRef,
}: AsyncAutocompleteInputProps<V>) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const anchorRef = useRef<HTMLDivElement>(null);
  const listId = useId();

  const selectedValues = useMemo(
    () => new Set(selected.map((item) => item.value)),
    [selected],
  );

  const focusInput = () => {
    anchorRef.current?.querySelector("input")?.focus();
  };

  const handleSelectOption = (option: AsyncAutocompleteOption<V>) => {
    if (option.disabled) return;
    if (onOptionSelect) {
      onOptionSelect(option);
      return;
    }
    search.onValueChange("");
    if (selectedValues.has(option.value)) {
      onValueChange(selected.filter((item) => item.value !== option.value));
      return;
    }
    onValueChange([...selected, option]);
  };

  const handleQueryChange = (nextValue: string) => {
    setOpen(true);
    setActiveIndex(null);
    search.onValueChange(nextValue);
  };

  const handleEdit = (item: AsyncAutocompleteOption<V>) => {
    if (item.disabled || !onEditItem) return;
    onEditItem(item);
    setActiveIndex(null);
    setOpen(true);
    focusInput();
  };

  const handleRemove = (removedValue: V) => {
    onValueChange(
      selected.filter(
        (item) => item.value !== removedValue || Boolean(item.disabled),
      ),
    );
  };

  const removeActiveItem = (index: number, nextIndex: number) => {
    const target = selected[index];
    if (!target || target.disabled) return;
    const remaining = selected.filter((_, itemIndex) => itemIndex !== index);
    onValueChange(remaining);
    setActiveIndex(
      nextIndex >= 0 && nextIndex < remaining.length ? nextIndex : null,
    );
  };

  const handleActiveChipKeyDown = (
    event: KeyboardEvent<HTMLInputElement>,
    index: number,
  ) => {
    switch (event.key) {
      case "ArrowLeft":
        setActiveIndex(Math.max(0, index - 1));
        break;
      case "ArrowRight":
        setActiveIndex(index + 1 < selected.length ? index + 1 : null);
        break;
      case "Backspace":
        removeActiveItem(index, Math.max(0, index - 1));
        break;
      case "Delete":
        removeActiveItem(index, index);
        break;
      case "Enter": {
        const activeItem = selected[index];
        if (activeItem && onEditItem) {
          handleEdit(activeItem);
          break;
        }
        return;
      }
      case "Escape":
        setActiveIndex(null);
        break;
      default:
        setActiveIndex(null);
        return;
    }
    event.preventDefault();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (activeIndex !== null) {
      handleActiveChipKeyDown(event, activeIndex);
      return;
    }
    if (event.key === "Escape") {
      setOpen(false);
      return;
    }
    const { selectionStart, selectionEnd } = event.currentTarget;
    const isCaretAtStart = selectionStart === 0 && selectionEnd === 0;
    if (
      selected.length > 0 &&
      isCaretAtStart &&
      (event.key === "Backspace" || event.key === "ArrowLeft")
    ) {
      event.preventDefault();
      if (onEditItem) {
        setActiveIndex(selected.length - 1);
      } else if (event.key === "Backspace") {
        let lastRemovableIndex = -1;
        for (let i = selected.length - 1; i >= 0; i -= 1) {
          if (!selected[i]?.disabled) {
            lastRemovableIndex = i;
            break;
          }
        }
        if (lastRemovableIndex >= 0) removeActiveItem(lastRemovableIndex, -1);
      } else {
        setActiveIndex(selected.length - 1);
      }
    }
  };

  const handleFocus = () => {
    setOpen(true);
  };

  const handleBlur = (event: FocusEvent<HTMLInputElement>) => {
    if (event.relatedTarget?.closest("[data-async-autocomplete-input]")) return;
    const currentQuery = search.value;
    setOpen(false);
    setActiveIndex(null);
    onBlur?.(currentQuery);
  };

  const handleToggleOpen = () => {
    if (open) {
      setOpen(false);
      return;
    }
    setOpen(true);
    focusInput();
  };

  const handleContainerMouseDown = (event: MouseEvent<HTMLDivElement>) => {
    if (event.target instanceof Element && event.target.closest("button")) {
      return;
    }
    setOpen(true);
    focusInput();
  };

  const handleKeepInputFocused = (event: { preventDefault: () => void }) => {
    event.preventDefault();
  };

  const handleInteractOutside = (event: {
    target: EventTarget | null;
    preventDefault: () => void;
  }) => {
    if (
      event.target instanceof Element &&
      event.target.closest("[data-async-autocomplete-input]")
    ) {
      event.preventDefault();
    }
  };

  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen);
  };

  const showEmpty = !loading && options.length === 0;

  return (
    <Command
      label={ariaLabel}
      shouldFilter={false}
      loop
      className="h-auto overflow-visible rounded-none bg-transparent"
    >
      <Popover open={open} onOpenChange={handleOpenChange}>
        <PopoverAnchor asChild>
          <div
            ref={anchorRef}
            data-async-autocomplete-input
            onMouseDown={handleContainerMouseDown}
            className={cn(
              "ph-no-capture bg-background border-input flex min-h-8 w-full cursor-pointer items-center gap-1 rounded-sm border py-1 pr-1 pl-1.5 text-sm focus-within:border-foreground/40 focus-within:ring-foreground/10 focus-within:ring-3",
              error &&
                "border-destructive focus-within:border-destructive focus-within:ring-destructive/40",
            )}
          >
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
              {selected.length === 0 && emptyTag ? (
                <Tag
                  text={emptyTag.label}
                  icon={emptyTag.icon}
                  corners="nested"
                  remove={
                    emptyTag.onRemove
                      ? { onRemove: emptyTag.onRemove }
                      : undefined
                  }
                />
              ) : (
                selected.map((item, index) => (
                  <AsyncAutocompleteChip
                    key={item.value}
                    item={item}
                    isActive={index === activeIndex}
                    onEdit={onEditItem ? handleEdit : undefined}
                    onRemove={handleRemove}
                  />
                ))
              )}
              <CommandPrimitive.Input
                ref={inputRef}
                id={id}
                name={name}
                aria-label={ariaLabel}
                aria-controls={listId}
                aria-expanded={open}
                aria-describedby={ariaDescribedBy}
                aria-invalid={error || undefined}
                className="placeholder:text-muted-foreground h-6 min-w-28 flex-1 cursor-pointer border-0 bg-transparent p-0 px-1 text-sm shadow-none outline-hidden focus:cursor-text focus:ring-0 disabled:cursor-not-allowed"
                placeholder={placeholder}
                value={search.value}
                onValueChange={handleQueryChange}
                onKeyDown={handleKeyDown}
                onFocus={handleFocus}
                onBlur={handleBlur}
              />
            </div>
            <button
              type="button"
              aria-label={open ? "Close options" : "Open options"}
              tabIndex={-1}
              className="enabled:hover:bg-accent flex size-6 shrink-0 cursor-pointer items-center justify-center self-start rounded-sm disabled:cursor-not-allowed"
              onMouseDown={handleKeepInputFocused}
              onClick={handleToggleOpen}
            >
              <DropdownIndicator color={error ? "destructive" : "tertiary"} />
            </button>
          </div>
        </PopoverAnchor>
        <PopoverContent
          align="start"
          onOpenAutoFocus={handleKeepInputFocused}
          onCloseAutoFocus={handleKeepInputFocused}
          onMouseDown={handleKeepInputFocused}
          onInteractOutside={handleInteractOutside}
          onWheel={stopScrollPropagation()}
          onTouchMove={stopScrollPropagation()}
          className="w-(--radix-popover-trigger-width) min-w-0 overflow-hidden p-0"
        >
          <CommandList
            id={listId}
            aria-busy={Boolean(loading)}
            className="ph-no-capture max-h-96 p-1.5"
          >
            {notice ? (
              <div className="mb-1.5">
                <Banner variant={notice.variant} title={notice.title}>
                  {notice.description}
                </Banner>
              </div>
            ) : null}
            {options.map((option) => (
              <AsyncAutocompleteOptionItem
                key={option.value}
                option={option}
                checked={option.checked ?? selectedValues.has(option.value)}
                onSelect={handleSelectOption}
              />
            ))}
            {loading ? (
              <div
                role="status"
                className="text-muted-foreground flex items-center gap-2 px-2 py-2 text-sm"
              >
                <LoaderCircle
                  size="base"
                  aria-hidden
                  __rawClassName="animate-spin"
                />
                <span>{loading.message}</span>
              </div>
            ) : null}
            {showEmpty ? (
              <div className="text-muted-foreground py-4 text-center text-sm">
                {emptyMessage}
              </div>
            ) : null}
          </CommandList>
        </PopoverContent>
      </Popover>
    </Command>
  );
}
