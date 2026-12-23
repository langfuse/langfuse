import { useRef, useState, type Ref } from "react";
import { CornerDownLeft } from "@langfuse/icons";

import { ControlledSelectInput } from "@/src/components/design-system/fields/ControlledSelectInput/ControlledSelectInput";

export type ModelNameSelectProps = {
  value: string;
  onChange: (value: string) => void;
  onBlur: () => void;
  /** Called whenever the list opens, so suggestions load only when wanted. */
  onOpen: () => void;
  placeholder: string;
  /** Model names to suggest; the typed text or current value always leads. */
  suggestions: string[];
  isLoadingSuggestions: boolean;
  ref?: Ref<HTMLButtonElement>;
};

/**
 * Picks a model name from suggestions or takes the typed text as it is.
 * Closing the list without picking keeps what was typed.
 */
export function ModelNameSelect({
  value,
  onChange,
  onBlur,
  onOpen,
  placeholder,
  suggestions,
  isLoadingSuggestions,
  ref,
}: ModelNameSelectProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const picked = useRef(false);
  const typed = search.trim();
  const query = typed.toLowerCase();
  const matches = suggestions.filter((model) =>
    model.toLowerCase().includes(query),
  );
  // The first row is what Enter keeps: the typed text, else the current value.
  const draft = typed || value;
  const options = [
    ...(draft ? [{ value: draft, label: draft, icon: CornerDownLeft }] : []),
    ...matches
      .filter((model) => model !== draft)
      .map((model) => ({ value: model, label: model })),
  ];

  return (
    <ControlledSelectInput<string>
      ref={ref}
      aria-label={placeholder}
      openState={{
        open,
        onOpenChange: (nextOpen) => {
          if (nextOpen) {
            picked.current = false;
            onOpen();
          } else if (!picked.current && typed) {
            onChange(typed);
          }
          setOpen(nextOpen);
        },
      }}
      value={value ? { value, label: value } : null}
      onValueChange={(option) => {
        picked.current = true;
        onChange(option.value);
      }}
      onBlur={onBlur}
      placeholder={placeholder}
      search={{
        placeholder: "Model name",
        value: search,
        onValueChange: setSearch,
      }}
      loading={
        isLoadingSuggestions ? { message: "Loading models…" } : undefined
      }
      options={options}
      emptyMessage="No models found"
      virtualized
      noCapture
    />
  );
}
