import { Check, Copy } from "@langfuse/icons";

import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { useCopyToClipboard } from "@/src/hooks/useCopyToClipboard.pure";
import { cn } from "@/src/utils/tailwind";

export type KeyRowValue = {
  label: string;
  /** What a copy puts on the clipboard. */
  value: string;
  /** What the row shows: a masked secret, or a placeholder before the key exists. */
  shown: string;
};

type KeyRowProps = {
  row: KeyRowValue;
  /** Placeholder rows show no copy, so nothing unusable lands on the clipboard. */
  isCopyable: boolean;
  onAfterCopy: () => void;
};

/** One environment variable: its name, its value and a copy of that value. */
export function KeyRow({ row, isCopyable, onAfterCopy }: KeyRowProps) {
  const { copy, copyStatus } = useCopyToClipboard();
  const isCopied = copyStatus.kind === "copied";
  const copyLabel = copyLabelOf(copyStatus.kind, row.label);
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 rounded-sm py-0.5 pr-0.5 pl-2 @lg:grid-cols-[13rem_minmax(0,1fr)_auto]">
      <span
        className="text-foreground-secondary col-span-full truncate @lg:col-span-1"
        title={row.label}
      >
        {row.label}
      </span>
      <span
        className={cn("truncate", !isCopyable && "text-muted-foreground")}
        title={row.shown}
      >
        {row.shown}
      </span>
      {isCopyable ? (
        <IconButton
          icon={isCopied ? Check : Copy}
          label={copyLabel}
          size="xs"
          variant="ghost"
          onClick={() => {
            copy(row.value)
              .then(onAfterCopy)
              .catch(() => undefined);
          }}
        />
      ) : (
        <span aria-hidden="true" className="size-5" />
      )}
    </li>
  );
}

function copyLabelOf(
  status: "idle" | "copied" | "failed",
  label: string,
): string {
  if (status === "copied") return `Copied ${label}`;
  if (status === "failed") return `Couldn't copy ${label}`;
  return `Copy ${label}`;
}
