import { KeyRow, type KeyRowValue } from "../KeyRow/KeyRow";

type KeyRowsProps = {
  rows: KeyRowValue[];
  isCopyable: boolean;
  onAfterCopy: () => void;
};

/** Environment variables as rows, each with its own copy. */
export function KeyRows({ rows, isCopyable, onAfterCopy }: KeyRowsProps) {
  return (
    <ul className="bg-surface-section @container grid gap-px rounded-md p-1 font-mono text-xs">
      {rows.map((row) => (
        <KeyRow
          key={row.label}
          row={row}
          isCopyable={isCopyable}
          onAfterCopy={onAfterCopy}
        />
      ))}
    </ul>
  );
}
