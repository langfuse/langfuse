/** A big number with an optional muted note beside it. Sits in a `dl`. */
export function AgentMetricTile({
  label,
  value,
  note,
  busy,
}: {
  label: string;
  value: string | number;
  note?: string | null;
  busy?: boolean;
}) {
  return (
    <div className="bg-muted flex flex-col gap-1 rounded-md p-3">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd
        className="flex flex-wrap items-baseline gap-x-2 text-xl font-bold tabular-nums"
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
