export type AgentStat = {
  label: string;
  value: string;
  note: string | null;
  busy?: boolean;
};

/** An agent's key numbers as one bordered strip: a cell each, four across when there is room. */
export function AgentStatStrip({ stats }: { stats: AgentStat[] }) {
  return (
    <div className="@container">
      <dl className="bg-border grid grid-cols-2 gap-px overflow-hidden rounded-md border @2xl:grid-cols-4">
        {stats.map((stat) => (
          <div
            key={stat.label}
            className="bg-background flex flex-col gap-1 p-3"
          >
            <dt className="text-muted-foreground text-xs">{stat.label}</dt>
            <dd
              className="flex flex-col text-xl font-bold tabular-nums"
              aria-busy={stat.busy}
            >
              {stat.value}
              {stat.note && (
                <span className="text-muted-foreground text-xs font-normal">
                  {stat.note}
                </span>
              )}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
