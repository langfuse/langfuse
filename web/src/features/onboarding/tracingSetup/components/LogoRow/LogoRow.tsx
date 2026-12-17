import { SkeletonText } from "@/src/components/design-system/SkeletonText/SkeletonText";
import type { BrandMark } from "../../types";
import { BrandMarkTile } from "../BrandMarkTile/BrandMarkTile";

export type RowLogo = { name: string; mark: BrandMark };

type LogoRowProps = {
  logos: RowLogo[];
  /** What the row stands for, e.g. "100+ integrations". */
  count: string;
  /** What the count covers, after it. */
  detail: string;
  /** Grey discs and bars in place of the marks and words, the same size. */
  isLoading: boolean;
};

/** Overlapping brand marks with a count beside them: what a card works with. */
export function LogoRow({ logos, count, detail, isLoading }: LogoRowProps) {
  return (
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
      <ul
        aria-label={`Works with ${logos.map(({ name }) => name).join(", ")}`}
        className="flex -space-x-1"
      >
        {logos.map((logo) => (
          <li
            key={logo.name}
            title={isLoading ? undefined : logo.name}
            className="ring-muted rounded-full ring-2"
          >
            {isLoading ? (
              <span className="bg-background block size-5 animate-pulse rounded-full" />
            ) : (
              <BrandMarkTile mark={logo.mark} size="sm" />
            )}
          </li>
        ))}
      </ul>
      {isLoading ? (
        <p className="text-xs">
          <span className="font-bold">
            <SkeletonText text={count} />
          </span>
          <SkeletonText text={`, ${detail}`} />
        </p>
      ) : (
        <p className="text-muted-foreground text-xs">
          <span className="text-foreground font-bold">{count}</span>, {detail}
        </p>
      )}
    </div>
  );
}
