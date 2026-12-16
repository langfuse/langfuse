import Decimal from "decimal.js";

type FormatUsdOptions =
  | {
      style: "adaptive" | "cents";
      minimumFractionDigits?: never;
      maximumFractionDigits?: never;
    }
  | {
      style?: never;
      minimumFractionDigits?: number;
      maximumFractionDigits?: number;
    };

const ONE_CENT = 0.01;
const MAX_SUB_CENT_FRACTION_DIGITS = 10;

export const formatUsd = (
  amount?: number | bigint | Decimal,
  options: FormatUsdOptions = {},
) => {
  const value = (amount instanceof Decimal ? amount.toNumber() : amount) ?? 0;
  const magnitude = typeof value === "number" ? Math.abs(value) : Infinity;
  const belowHalfCent =
    options.style === "cents" && magnitude > 0 && magnitude < ONE_CENT / 2;

  let maximumFractionDigits = options.maximumFractionDigits ?? 6;
  if (options.style !== undefined) {
    maximumFractionDigits = 2;
    if (options.style === "adaptive" && magnitude > 0 && magnitude < ONE_CENT) {
      // Preserve roughly three significant digits without stretching table cells.
      maximumFractionDigits = Math.min(
        2 + Math.ceil(-Math.log10(magnitude)),
        MAX_SUB_CENT_FRACTION_DIGITS,
      );
    }
  }

  const formatted = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",

    // https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/NumberFormat/NumberFormat#minimumfractiondigits
    minimumFractionDigits: options.minimumFractionDigits ?? 2,
    // https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/NumberFormat/NumberFormat#maximumfractiondigits
    maximumFractionDigits,
  }).format(belowHalfCent ? ONE_CENT : value);

  // A nonzero cost that rounds to zero should still read as a cost.
  return belowHalfCent ? `${value < 0 ? "-" : ""}<${formatted}` : formatted;
};
