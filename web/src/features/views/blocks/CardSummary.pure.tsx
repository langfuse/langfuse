import { type ReactNode } from "react";

export function CardSummary({
  title,
  stats,
  children,
}: {
  title: string;
  stats: { label: string; value: string }[];
  children: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex min-w-0 items-center justify-between gap-2">
        <span className="truncate text-sm font-bold" title={title}>
          {title}
        </span>
        {children}
      </div>
      <dl
        className={`grid gap-x-4 gap-y-2 ${stats.length > 3 ? "grid-cols-2" : "grid-cols-3"}`}
      >
        {stats.map((stat) => (
          <div key={stat.label} className="flex min-w-0 flex-col gap-1">
            <dt
              className="text-muted-foreground truncate text-xs"
              title={stat.label}
            >
              {stat.label}
            </dt>
            <dd
              className="text-foreground-secondary truncate font-mono text-sm tabular-nums"
              title={stat.value}
            >
              {stat.value}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
