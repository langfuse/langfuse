import type { ReactNode } from "react";

export function SampleHeader({
  title,
  count,
  children,
  nav,
}: {
  title: string;
  count: string | null;
  /** Texts after the title, on the title's baseline. */
  children?: ReactNode;
  /** Prev/next arrows, centred in the row. */
  nav?: ReactNode;
}) {
  return (
    <div className="flex min-h-7 shrink-0 items-center gap-2">
      <div className="flex min-w-0 flex-1 items-baseline gap-2">
        <h3
          className="min-w-0 truncate text-base font-bold"
          title={count ? `${title} ${count}` : title}
        >
          {title}
          {count ? (
            <span className="text-muted-foreground text-sm font-normal">
              {" "}
              {count}
            </span>
          ) : null}
        </h3>
        {children}
      </div>
      {nav}
    </div>
  );
}
