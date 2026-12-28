import Link from "next/link";
import { ClipboardPen } from "@langfuse/icons";
import styles from "./InAppAgentReportCard.module.css";

export function InAppAgentReportCard({
  title,
  href,
}: {
  title: string;
  href: string;
}) {
  return (
    <div className="ph-no-capture min-w-0">
      <Link
        href={href}
        className="group bg-surface-section border-border/80 hover:border-border-contrast hover:bg-muted/70 focus-visible:ring-ring relative flex w-full items-center gap-3 overflow-hidden rounded-xl border px-3.5 py-3 no-underline transition-colors focus-visible:ring-2 focus-visible:outline-hidden"
      >
        <span className="flex min-w-0 flex-1 flex-col gap-1 pr-2">
          <span className="text-muted-foreground inline-flex items-center gap-1.5 text-xs leading-tight">
            <ClipboardPen size="sm" color="inherit" aria-hidden />
            <span>Report</span>
          </span>
          <span
            className="text-foreground truncate text-sm leading-tight font-bold"
            title={title}
          >
            {title}
          </span>
        </span>
        <span
          aria-hidden
          className="bg-card border-border -mb-4 flex h-13 w-20 shrink-0 flex-col justify-between self-end rounded-t-md border border-b-0 px-2 pt-1.5 pb-2 shadow-xs transition-transform group-hover:-translate-y-0.5 motion-reduce:transform-none"
        >
          <span className="flex flex-col gap-1">
            <span className="bg-foreground/20 block h-1 w-10 rounded-full" />
            <span className="bg-muted-foreground/25 block h-1 w-14 rounded-full" />
          </span>
          <span className="flex items-end gap-1 pt-1">
            <span
              className={`block h-2.5 w-2.5 rounded-t-[2px] ${styles.miniBarViolet}`}
            />
            <span
              className={`block h-4 w-2.5 rounded-t-[2px] ${styles.miniBarBlue}`}
            />
            <span
              className={`block h-3 w-2.5 rounded-t-[2px] ${styles.miniBarAmber}`}
            />
            <span
              className={`block h-5 w-2.5 rounded-t-[2px] ${styles.miniBarViolet}`}
            />
          </span>
        </span>
      </Link>
    </div>
  );
}
