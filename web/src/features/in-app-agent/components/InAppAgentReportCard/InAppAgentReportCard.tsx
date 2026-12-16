import Link from "next/link";
import { ChevronRight, ClipboardPen } from "@langfuse/icons";
import { Card } from "@/src/components/design-system/Card/Card";

export function InAppAgentReportCard({
  title,
  href,
}: {
  title: string;
  href: string;
}) {
  return (
    <div className="ph-no-capture min-w-0">
      <Card>
        <Link
          href={href}
          className="hover:bg-muted/60 focus-visible:ring-ring flex w-full items-center gap-3 px-3 py-2.5 no-underline transition-colors focus-visible:ring-2 focus-visible:outline-hidden focus-visible:ring-inset"
        >
          <span
            aria-hidden
            className="bg-muted text-muted-foreground group-hover:text-foreground flex size-9 shrink-0 items-center justify-center rounded-md transition-colors"
          >
            <ClipboardPen size="base" color="inherit" />
          </span>
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span
              className="text-foreground truncate text-sm leading-tight font-medium"
              title={title}
            >
              {title}
            </span>
            <span className="text-muted-foreground truncate text-xs leading-tight">
              Report
            </span>
          </span>
          <ChevronRight
            size="base"
            color="muted"
            __rawClassName="shrink-0 transition-transform group-hover:translate-x-0.5"
            aria-hidden
          />
        </Link>
      </Card>
    </div>
  );
}
