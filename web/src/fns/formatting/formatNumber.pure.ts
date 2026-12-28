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
  const minimumDigits =
    minimumFractionDigits ?? (notation === "standard" ? 2 : undefined);
  return Intl.NumberFormat("en-US", {
    notation,
    useGrouping: notation === "standard" ? true : undefined,
    minimumFractionDigits: minimumDigits,
    maximumFractionDigits: maximumFractionDigits ?? minimumDigits ?? 2,
  }).format(value ?? 0);
};
