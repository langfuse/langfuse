/**
 * Leading characters that spreadsheet applications (Excel, Google Sheets,
 * LibreOffice Calc) interpret as formulas when opening a CSV cell (CWE-1236).
 */
export const CSV_FORMULA_TRIGGER_PREFIXES = [
  "=",
  "+",
  "-",
  "@",
  "\t",
  "\r",
] as const;

const CSV_FORMULA_PREFIX_REGEX = /^[=+\-@\t\r]/;
const CSV_DOUBLE_QUOTE = /"/g;

export function neutralizeCsvFormula(value: string): string {
  return CSV_FORMULA_PREFIX_REGEX.test(value) ? `'${value}` : value;
}

export function isPlainCsvNumericValue(value: unknown): boolean {
  return (
    (typeof value === "number" && Number.isFinite(value)) ||
    typeof value === "bigint"
  );
}

export function escapeCsvCell(
  value: string,
  {
    quote = "minimal",
    neutralizeFormulas = true,
  }: {
    quote?: "minimal" | "always";
    neutralizeFormulas?: boolean;
  } = {},
): string {
  const safe = neutralizeFormulas ? neutralizeCsvFormula(value) : value;
  if (
    quote === "always" ||
    safe.includes(",") ||
    safe.includes('"') ||
    safe.includes("\n") ||
    safe.includes("\r")
  ) {
    return `"${safe.replace(CSV_DOUBLE_QUOTE, '""')}"`;
  }
  return safe;
}
