import { useRef } from "react";
import { Pencil } from "@langfuse/icons";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";

/** A name shown as text that edits in place; the pencil focuses it. */
export function InlineNameField({
  value,
  onChange,
  label,
  placeholder,
  size = "sm",
  autoFocus = false,
  maxLength = 200,
  emptyFallback,
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
  placeholder: string;
  size?: "sm" | "lg";
  autoFocus?: boolean;
  maxLength?: number;
  /** Restored on blur when the field is left empty. */
  emptyFallback?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <span className="flex min-w-0 items-center gap-1">
      <input
        ref={input}
        aria-label={label}
        placeholder={placeholder}
        value={value}
        maxLength={maxLength}
        autoFocus={autoFocus}
        onChange={(event) => onChange(event.target.value)}
        onBlur={() => {
          if (emptyFallback && !value.trim()) onChange(emptyFallback);
        }}
        className={`placeholder:text-muted-foreground hover:bg-muted focus:bg-muted -mx-1 field-sizing-content max-w-full min-w-8 rounded-sm border-0 bg-transparent px-1 py-0.5 font-bold shadow-none outline-hidden focus:ring-0 ${size === "lg" ? "text-lg leading-tight" : "text-sm"}`}
      />
      <IconButton
        label={`Rename: ${label}`}
        icon={Pencil}
        size="sm"
        variant="plain"
        onClick={() => {
          input.current?.focus();
          input.current?.select();
        }}
      />
    </span>
  );
}
