/* eslint-disable @repo/no-style-props, @repo/component-file-structure */
import { cn } from "@/src/utils/tailwind";

/**
 * Skeletons standing in for one surface. Invisible for the first 150ms so a
 * fast load never flashes them; static fill, no pulse; inert, so real controls
 * rendered as part of the placeholder take no input.
 */
function SkeletonGroup({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      aria-hidden="true"
      inert
      className={cn(
        "animate-appear-delayed opacity-0 [&_.bg-skeleton]:animate-none",
        className,
      )}
      {...props}
    />
  );
}

export { SkeletonGroup };
