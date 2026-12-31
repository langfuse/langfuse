import { useRef, useState } from "react";
import { InlineNameField } from "@/src/features/dashboard-blocks/multi-query/InlineNameField";
import { commitsImeComposition } from "@/src/utils/commitsImeComposition.pure";

/** A header title renamed in place. Enter or leaving the field saves the trimmed name, Escape restores it, and a click selects it. Remount it when the saved name changes. */
export function TitleRenameField({
  name,
  label,
  onRename,
}: {
  name: string;
  /** Accessible name of the field. */
  label: string;
  onRename: (name: string) => void;
}) {
  const [draft, setDraft] = useState(name);
  const cancelled = useRef(false);
  const selectOnClick = useRef(false);
  return (
    <InlineNameField
      size="lg"
      label={label}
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
          if (commitsImeComposition(event.nativeEvent)) return;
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
