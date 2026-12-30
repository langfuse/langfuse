export const formatNumber = (
  value?: number | bigint,
  {
    notation = "standard",
    minimumFractionDigits,
    maximumFractionDigits,
  }: {
    notation?: "standard" | "compact";
    minimumFractionDigits?: number;
    maximumFractionDigits?: number;
  } = {},
) => {
  const defaultMinimum =
    notation === "standard"
      ? Math.min(2, maximumFractionDigits ?? 2)
      : undefined;
  const minimumDigits = minimumFractionDigits ?? defaultMinimum;
  return Intl.NumberFormat("en-US", {
    notation,
    useGrouping: notation === "standard" ? true : undefined,
    minimumFractionDigits: minimumDigits,
    maximumFractionDigits: maximumFractionDigits ?? minimumDigits ?? 2,
  }).format(value ?? 0);
};
