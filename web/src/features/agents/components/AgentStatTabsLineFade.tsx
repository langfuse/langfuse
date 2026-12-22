const EDGE = "absolute top-0 h-px w-5";

/**
 * Lies over the top line of the box around the stat tabs, at each round corner.
 * It clears the line past the corner, draws the corner's own top row there, and
 * lets the neighbour's line fade back in, so the neighbour reads as a tab
 * tucked behind. Drawn for a right corner and mirrored for a left one.
 */
export function AgentStatTabsLineFade({
  count,
  picked,
}: {
  count: number;
  picked: number;
}) {
  return (
    <div
      aria-hidden
      className="@container pointer-events-none absolute inset-x-px top-0"
    >
      <div className="hidden @2xl:grid @2xl:grid-cols-4">
        {Array.from({ length: count }, (_, index) => (
          <span key={index} className="relative h-px">
            {index !== picked && (
              <span
                className={
                  EDGE +
                  (index > picked ? " -left-1.5" : " -right-1.5 -scale-x-100")
                }
              >
                <span className="bg-background absolute inset-0 mask-r-from-1">
                  <span className="bg-muted/50 absolute inset-0" />
                </span>
                <span className="absolute top-0 left-0 h-px w-1.5 overflow-hidden">
                  <span className="border-border absolute inset-x-0 top-0 h-1.5 rounded-tr-md border-t border-r" />
                </span>
              </span>
            )}
          </span>
        ))}
      </div>
    </div>
  );
}
