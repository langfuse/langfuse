import Link from "next/link";
import { LayoutDashboard } from "@langfuse/icons";
import { formatDistanceToNowStrict } from "date-fns";

import { type RecentView } from "@/src/features/recent-views/useRecentViews";

/** A link back to the dashboard this user opened last. */
export function HomeJumpBack({ dashboard }: { dashboard: RecentView }) {
  return (
    <section className="flex min-w-0 flex-col gap-1.5">
      <h2 className="text-muted-foreground text-sm font-bold">Jump back in</h2>
      <Link
        href={dashboard.href}
        className="hover:bg-muted -mx-2 flex h-8 items-baseline gap-2 rounded-md px-2 text-sm leading-8"
      >
        <span className="flex self-center">
          <LayoutDashboard size="base" color="muted" aria-hidden />
        </span>
        <span
          title={dashboard.title}
          className="ph-no-capture min-w-0 flex-1 truncate"
        >
          {dashboard.title}
        </span>
        <span className="text-foreground-tertiary shrink-0">
          Viewed{" "}
          {formatDistanceToNowStrict(dashboard.viewedAt, { addSuffix: true })}
        </span>
      </Link>
    </section>
  );
}
