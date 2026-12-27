import type { ReactNode } from "react";

type BlockHeaderProps = {
  /** What to do with the block below, e.g. "Run in your terminal" or "Add to your .env". */
  label: string;
  /** A file or path after the label, set as code. */
  file?: string;
  /** The block's actions, on the right; left out for placeholders. */
  children?: ReactNode;
};

/** The row right above a copyable block: what to do on the left, its actions on the right, one height everywhere. */
export function BlockHeader({ label, file, children }: BlockHeaderProps) {
  return (
    <div className="flex min-h-7 flex-wrap items-center justify-between gap-2">
      <p className="text-sm font-bold">
        {label}
        {file ? (
          <>
            {" "}
            <code className="font-mono">{file}</code>
          </>
        ) : null}
      </p>
      {children ? (
        <div className="flex flex-wrap items-center gap-1.5">{children}</div>
      ) : null}
    </div>
  );
}
