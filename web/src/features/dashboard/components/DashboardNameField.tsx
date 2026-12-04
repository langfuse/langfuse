import { useState } from "react";
import { InlineNameField } from "@/src/features/dashboard-blocks/multi-query/InlineNameField";

/** The dashboard name in the page header, renamed in place. Remount it when the saved name changes. */
export function DashboardNameField({
  name,
  onRename,
}: {
  name: string;
  onRename: (name: string) => void;
}) {
  const [draft, setDraft] = useState(name);
  return (
    <InlineNameField
      size="lg"
      label="Dashboard name"
      placeholder={name}
      placeholderIsName
      value={draft}
      onChange={setDraft}
      emptyFallback={name}
      explicitSave={{
        onSave: (value) => {
          setDraft(value);
          if (value !== name) onRename(value);
        },
        onCancel: () => setDraft(name),
      }}
    />
  );
}
