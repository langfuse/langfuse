import { useState, type Ref } from "react";
import { Command as CommandPrimitive } from "cmdk";
import { CornerDownLeft } from "@langfuse/icons";

import { Command, CommandItem, CommandList } from "@/src/components/ui/command";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from "@/src/components/ui/popover";

const MAX_SUGGESTIONS = 50;
/** The typed text's row; cmdk selects it first, so Enter keeps what was typed. */
const TYPED_VALUE = "\u0000typed";

export type ModelNameInputProps = {
  value: string;
  onChange: (value: string) => void;
  onBlur: () => void;
  onFocus: () => void;
  name: string;
  placeholder: string;
  /** Model names to suggest while typing; any other text stays valid. */
  suggestions: string[];
  ref?: Ref<HTMLInputElement>;
};

/** A free-text model name field that suggests matching model names while typing. */
export function ModelNameInput({
  value,
  onChange,
  onBlur,
  onFocus,
  name,
  placeholder,
  suggestions,
  ref,
}: ModelNameInputProps) {
  const [open, setOpen] = useState(false);
  const query = value.trim().toLowerCase();
  const matches = suggestions
    .filter((model) => model !== value && model.toLowerCase().includes(query))
    .slice(0, MAX_SUGGESTIONS);
  const showTypedValue = value.trim() !== "";
  const isOpen = open && matches.length > 0;

  const keepInputFocused = (event: { preventDefault: () => void }) => {
    event.preventDefault();
  };

  const select = (model: string) => {
    if (model !== TYPED_VALUE) onChange(model);
    setOpen(false);
  };

  return (
    <Command
      label={placeholder}
      shouldFilter={false}
      loop
      vimBindings={false}
      className="h-auto min-w-0 flex-1 overflow-visible rounded-none bg-transparent"
    >
      <Popover open={isOpen} onOpenChange={setOpen}>
        <PopoverAnchor asChild>
          <CommandPrimitive.Input
            ref={ref}
            name={name}
            data-1p-ignore
            autoComplete="off"
            aria-expanded={isOpen}
            placeholder={placeholder}
            value={value}
            onValueChange={(nextValue) => {
              onChange(nextValue);
              setOpen(true);
            }}
            onFocus={() => {
              onFocus();
              setOpen(true);
            }}
            onBlur={() => {
              setOpen(false);
              onBlur();
            }}
            onKeyDown={(event) => {
              // cmdk's root handles list keys even with no list open; outside
              // the list, and for Home/End, the keys keep their text-field meaning.
              if (!isOpen || event.key === "Home" || event.key === "End") {
                event.stopPropagation();
              }
            }}
            className="border-input bg-background placeholder:text-muted-foreground focus:border-foreground/40 focus:ring-foreground/10 flex h-7 w-full min-w-14 rounded-sm border px-2 py-1 text-sm focus:ring-3"
          />
        </PopoverAnchor>
        <PopoverContent
          align="start"
          onOpenAutoFocus={keepInputFocused}
          onCloseAutoFocus={keepInputFocused}
          onMouseDown={keepInputFocused}
          className="w-(--radix-popover-trigger-width) min-w-0 overflow-hidden p-0"
        >
          <CommandList className="ph-no-capture max-h-72 p-1.5">
            {showTypedValue ? (
              <CommandItem
                value={TYPED_VALUE}
                onSelect={select}
                className="font-mono text-xs"
              >
                <span title={value} className="min-w-0 flex-1 truncate">
                  {value}
                </span>
                <CornerDownLeft
                  size="base"
                  color="tertiary"
                  aria-hidden="true"
                />
              </CommandItem>
            ) : null}
            {matches.map((model) => (
              <CommandItem
                key={model}
                value={model}
                onSelect={select}
                className="font-mono text-xs"
              >
                <span title={model} className="min-w-0 flex-1 truncate">
                  <HighlightedMatch text={model} query={query} />
                </span>
              </CommandItem>
            ))}
          </CommandList>
        </PopoverContent>
      </Popover>
    </Command>
  );
}

function HighlightedMatch({ text, query }: { text: string; query: string }) {
  const start = query ? text.toLowerCase().indexOf(query) : -1;
  if (start < 0) return text;
  const end = start + query.length;
  return (
    <>
      <span className="text-muted-foreground">{text.slice(0, start)}</span>
      <span className="text-foreground font-bold">
        {text.slice(start, end)}
      </span>
      <span className="text-muted-foreground">{text.slice(end)}</span>
    </>
  );
}
