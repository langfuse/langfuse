import { cva } from "class-variance-authority";

const countChipVariants = cva(
  "bg-border group-hover/button:bg-border-contrast text-2xs rounded-xs px-1 font-mono",
  {
    variants: {
      width: {
        hug: "",
        // Same width as a `w-6` loading placeholder, so swapping the two does not shift the layout.
        fixed: "inline-flex w-6 justify-center",
      },
    },
  },
);

type CountChipProps = {
  value: number | string;
  width?: "hug" | "fixed";
};

/** Darkens while an ancestor `group/button` is hovered, so it stays visible on the hover fill. */
export function CountChip({ value, width = "hug" }: CountChipProps) {
  return <span className={countChipVariants({ width })}>{value}</span>;
}
