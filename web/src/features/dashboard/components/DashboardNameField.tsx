import { useRef, useState } from "react";
import { InlineNameField } from "@/src/features/dashboard-blocks/multi-query/InlineNameField";

/** The dashboard name in the page header, renamed in place. Enter or leaving the field saves the trimmed name, Escape restores it, and a click selects it. Remount it when the saved name changes. */
export function DashboardNameField({
  name,
  onRename,
}: {
  name: string;
  onRename: (name: string) => void;
}) {
  const [draft, setDraft] = useState(name);
  const cancelled = useRef(false);
  const selectOnClick = useRef(false);
  return (
    <InlineNameField
      size="lg"
      label="Dashboard name"
      placeholder={name}
      placeholderIsName
      value={draft}
      onChange={setDraft}
      inputHandlers={{
        onMouseDown: (event) => {
          selectOnClick.current =
            document.activeElement !== event.currentTarget;
        },
        onClick: (event) => {
          const field = event.currentTarget;
          if (
            selectOnClick.current &&
            field.selectionStart === field.selectionEnd
          )
            field.select();
          selectOnClick.current = false;
        },
        onKeyDown: (event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Enter") event.currentTarget.blur();
          if (event.key === "Escape") {
            cancelled.current = true;
            setDraft(name);
            event.currentTarget.blur();
          }
        },
        onBlur: () => {
          if (cancelled.current) {
            cancelled.current = false;
            return;
          }
          const saved = (draft.trim() ? draft : name).trim();
          setDraft(saved);
          if (saved !== name) onRename(saved);
        },
      }}
    />
  );
}
