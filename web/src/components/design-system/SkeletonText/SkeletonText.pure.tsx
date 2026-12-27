type SkeletonTextProps = {
  /** Approximate width in characters of the surrounding font. */
  length: number;
};

export function SkeletonText({ length }: SkeletonTextProps) {
  return (
    <span
      aria-hidden="true"
      className="bg-skeleton inline-block h-[1cap] max-w-full rounded-sm"
      style={{ width: `${length}ch` }}
    />
  );
}
