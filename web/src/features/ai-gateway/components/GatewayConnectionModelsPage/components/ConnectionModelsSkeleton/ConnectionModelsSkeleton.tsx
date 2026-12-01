import type { ReactNode } from "react";

import { SkeletonGroup } from "@/src/components/ui/skeleton-group";

/**
 * Mirrors the models TableCard: the search field, then `filters` (live, so the
 * connection select stays usable), optional right-side actions, then the card.
 */
export function ConnectionModelsSkeleton({
  filters,
  actions,
}: {
  filters?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <span className="sr-only">Loading models</span>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-72 flex-1 items-center gap-2">
          <SkeletonGroup className="w-full max-w-sm min-w-0">
            <div className="bg-skeleton h-8 w-full rounded-md" />
          </SkeletonGroup>
          {filters ?? (
            <SkeletonGroup className="flex shrink-0 items-center gap-2">
              <div className="bg-skeleton h-8 w-56 rounded-md" />
            </SkeletonGroup>
          )}
        </div>
        {actions ? (
          <div className="ml-auto flex items-center gap-2">{actions}</div>
        ) : null}
      </div>
      <SkeletonGroup className="flex min-h-0 flex-1 flex-col">
        <div className="bg-skeleton min-h-64 w-full flex-1 rounded-md" />
      </SkeletonGroup>
    </div>
  );
}
