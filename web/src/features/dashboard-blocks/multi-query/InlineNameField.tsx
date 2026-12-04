import { useRef } from "react";
import { Pencil } from "@langfuse/icons";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";

/** A name shown as text that edits in place. On hover it gets a fill and the pencil shows; the pencil focuses it. */
export function InlineNameField({
  value,
  onChange,
  label,
  placeholder,
  size = "sm",
  maxLength = 200,
  emptyFallback,
  placeholderIsName = false,
  secondary = false,
  explicitSave,
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
  placeholder: string;
  size?: "sm" | "lg";
  maxLength?: number;
  /** Restored on blur when the field is left empty. */
  emptyFallback?: string;
  /** The placeholder is the default name, so it reads like one. */
  placeholderIsName?: boolean;
  /** A muted line under a name, in regular weight and without the pencil. */
  secondary?: boolean;
  /** Saves the trimmed name on Enter or blur and cancels on Escape; a click selects the text. Without it every change is final. */
  explicitSave?: { onSave: (value: string) => void; onCancel: () => void };
}) {
  const input = useRef<HTMLInputElement>(null);
  const cancelled = useRef(false);
  const selectOnClick = useRef(false);
  return (
    <span className="group/name flex min-w-0 items-center gap-1">
      <input
        ref={input}
        aria-label={label}
        placeholder={placeholder}
        value={value}
        maxLength={maxLength}
        onChange={(event) => onChange(event.target.value)}
        onMouseDown={(event) => {
          selectOnClick.current =
            Boolean(explicitSave) &&
            document.activeElement !== event.currentTarget;
        }}
        onClick={(event) => {
          const field = event.currentTarget;
          if (
            selectOnClick.current &&
            field.selectionStart === field.selectionEnd
          )
            field.select();
          selectOnClick.current = false;
        }}
        onKeyDown={(event) => {
          if (!explicitSave || event.nativeEvent.isComposing) return;
          if (event.key === "Enter") event.currentTarget.blur();
          if (event.key === "Escape") {
            cancelled.current = true;
            explicitSave.onCancel();
            event.currentTarget.blur();
          }
        }}
        onBlur={() => {
          if (cancelled.current) {
            cancelled.current = false;
            return;
          }
          const name = emptyFallback && !value.trim() ? emptyFallback : value;
          if (name !== value) onChange(name);
          explicitSave?.onSave(name.trim());
        }}
        className={`${placeholderIsName ? "placeholder:text-foreground" : "placeholder:text-muted-foreground"} group-hover/name:bg-border focus:bg-border -mx-1 field-sizing-content max-w-full min-w-8 cursor-text rounded-sm border-0 bg-transparent px-1 py-0.5 ${secondary ? "text-muted-foreground" : "font-bold"} shadow-none outline-hidden focus:ring-0 ${size === "lg" ? "text-lg leading-tight" : "text-sm"}`}
      />
      {!secondary && (
        <span className="[&_button]:group-hover/name:text-foreground flex opacity-0 group-focus-within/name:opacity-100 group-hover/name:opacity-100 pointer-coarse:opacity-100">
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
      )}
    </span>
  );
}
