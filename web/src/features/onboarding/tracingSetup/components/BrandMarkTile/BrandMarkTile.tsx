import { cn } from "@/src/utils/tailwind";
import type { BrandMark } from "../../types";

type BrandMarkTileProps = {
  mark: BrandMark;
  /** sm: 20px round, for logo rows and chips; md: 32px rounded square, for tiles. */
  size: "sm" | "md";
};

/** A brand's mark on a small tile; dark-ink images turn light in dark mode. Decorative: the name sits beside it. */
export function BrandMarkTile({ mark, size }: BrandMarkTileProps) {
  const isSmall = size === "sm";
  return (
    <span
      aria-hidden="true"
      className={cn(
        "bg-background text-foreground grid shrink-0 place-items-center overflow-hidden border",
        isSmall ? "size-5 rounded-full" : "size-8 rounded-lg",
      )}
    >
      {mark.kind === "icon" && (
        <mark.icon size={isSmall ? "sm" : "lg"} color="foreground" />
      )}
      {mark.kind === "image" && (
        <img
          src={mark.src}
          alt=""
          className={cn(
            mark.fill === "tile" && "size-full",
            mark.fill === "inset" && isSmall && "size-2.5",
            mark.fill === "inset" && !isSmall && "size-4",
            mark.isDarkInk && "dark:invert",
          )}
        />
      )}
    </span>
  );
}
