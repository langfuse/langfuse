import { SkeletonGroup } from "@/src/components/ui/skeleton-group";

/** Stands in for the cards while the first names load: the same grid and card box. */
export function AgentCardsSkeleton() {
  return (
    <SkeletonGroup className="@container">
      <div className="grid grid-cols-1 gap-3 @lg:grid-cols-2 @3xl:grid-cols-3 @6xl:grid-cols-4">
        {Array.from({ length: 12 }, (_, index) => (
          <div
            key={index}
            className="flex flex-col gap-4 rounded-md border px-4 py-5"
          >
            <div className="flex items-center gap-3">
              <div className="bg-skeleton size-9 shrink-0 rounded-full" />
              <div className="flex flex-col">
                <div className="flex h-lh items-center text-sm">
                  <div className="bg-skeleton h-3 w-28 rounded" />
                </div>
                <div className="flex h-lh items-center text-xs">
                  <div className="bg-skeleton h-3 w-20 rounded" />
                </div>
              </div>
            </div>
            <div className="h-8" />
          </div>
        ))}
      </div>
    </SkeletonGroup>
  );
}
