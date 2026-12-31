import { Pencil } from "@langfuse/icons";

import { IconButton } from "@/src/components/design-system/IconButton/IconButton";

/** ApiKeyNameCell shows a key's name over its masked secret key, with a rename button when the viewer may change it */
export function ApiKeyNameCell({
  name,
  displaySecretKey,
  onEditName,
}: {
  name: string | null;
  displaySecretKey: string;
  onEditName?: () => void;
}) {
  return (
    <div className="flex w-full min-w-0 items-center gap-1">
      <span className="flex min-w-0 flex-col items-start gap-0.5 leading-tight">
        <KeyName name={name} />
        <span
          className="text-muted-foreground max-w-full truncate font-mono text-[0.625rem] leading-tight"
          title={displaySecretKey}
        >
          {displaySecretKey}
        </span>
      </span>
      <EditNameButton onEditName={onEditName} />
    </div>
  );
}

/** KeyName shows a key's name, or a dash for a key without one */
function KeyName({ name }: { name: string | null }) {
  if (!name) return <span className="text-muted-foreground">—</span>;
  return (
    <span className="max-w-full min-w-0 truncate" title={name}>
      {name}
    </span>
  );
}

/** EditNameButton reveals a rename button on row hover, or a spacer when renaming is not allowed */
function EditNameButton({ onEditName }: { onEditName?: () => void }) {
  if (!onEditName) return <span aria-hidden="true" />;
  return (
    <span className="inline-flex shrink-0 p-1 opacity-0 transition-opacity group-hover/row:opacity-100 focus-within:opacity-100">
      <IconButton
        icon={Pencil}
        label="Edit name"
        size="xs"
        onClick={onEditName}
      />
    </span>
  );
}
