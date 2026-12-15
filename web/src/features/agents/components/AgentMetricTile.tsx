/** A big number with an optional muted note, beside it or on its own line. Sits in a `dl`. */
export function AgentMetricTile({
  label,
  value,
  note,
  stacked,
  busy,
}: {
  label: string;
  value: string | number;
  note?: string | null;
  /** Puts the note under the number instead of beside it. */
  stacked?: boolean;
  busy?: boolean;
}) {
  return (
    <div className="bg-muted flex flex-col gap-1 rounded-md p-3">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd
        className={
          "flex text-xl font-bold tabular-nums " +
          (stacked ? "flex-col" : "flex-wrap items-baseline gap-x-2")
        }
        aria-busy={busy}
      >
        {value}
        {note && (
          <span className="text-muted-foreground text-xs font-normal">
            {note}
          </span>
        )}
      </dd>
    </div>
  );
}
