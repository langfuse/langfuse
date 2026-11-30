import type { ReactNode } from "react";

import { SkeletonGroup } from "@/src/components/ui/skeleton-group";

/**
 * Mirrors the models table: the search field, then `filters` (live, so the provider
 * select stays usable), then the table. Without `filters`, they are skeletons too.
 */
export function ConnectionModelsSkeleton({ filters }: { filters?: ReactNode }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <span className="sr-only">Loading models</span>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <SkeletonGroup className="w-full max-w-120 md:w-96">
          <div className="bg-skeleton h-8 w-full rounded-md" />
        </SkeletonGroup>
        {filters ?? (
          <SkeletonGroup className="flex items-center gap-2">
            <div className="bg-skeleton h-8 w-56 rounded-md" />
            <div className="bg-skeleton size-8 rounded-md" />
          </SkeletonGroup>
        )}
      </div>
      <SkeletonGroup className="flex min-h-0 flex-1 flex-col">
        <div className="bg-skeleton min-h-64 w-full flex-1 rounded-md" />
      </SkeletonGroup>
    </div>
  );
}
