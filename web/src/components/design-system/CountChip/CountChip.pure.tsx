type CountChipProps = {
  value: number | string;
};

/** Darkens while an ancestor `group/button` is hovered, so it stays visible on the hover fill. */
export function CountChip({ value }: CountChipProps) {
  return (
    <span className="bg-border group-hover/button:bg-border-contrast text-2xs rounded-xs px-1 font-mono">
      {value}
    </span>
  );
}
