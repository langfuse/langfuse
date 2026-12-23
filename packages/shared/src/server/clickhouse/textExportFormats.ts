import type { ClickHouseSettings } from "@clickhouse/client";

/**
 * The ClickHouse output format and format settings of each text export file
 * type. Plain string keys, so loading this module reads no enum.
 */
export const CLICKHOUSE_TEXT_EXPORT_FORMATS = {
  CSV: {
    format: "CSVWithNames",
    settings: { format_csv_null_representation: "" },
  },
  JSON: {
    format: "JSONEachRow",
    settings: { output_format_json_array_of_rows: 1 },
  },
  JSONL: {
    format: "JSONEachRow",
    settings: { output_format_json_array_of_rows: 0 },
  },
} as const satisfies Record<
  "CSV" | "JSON" | "JSONL",
  { format: "CSVWithNames" | "JSONEachRow"; settings: ClickHouseSettings }
>;

/**
 * The text formats' encoding: unquoted 64-bit integers and decimals, unescaped
 * `/`, simple dates, and invalid UTF-8 written as U+FFFD. Small blocks bound
 * the memory of formatting wide rows.
 */
export const CLICKHOUSE_TEXT_EXPORT_SETTINGS = {
  max_block_size: "4096",
  output_format_json_quote_64bit_integers: 0,
  output_format_json_quote_decimals: 0,
  output_format_json_escape_forward_slashes: 0,
  output_format_json_validate_utf8: 1,
  date_time_output_format: "simple",
} as const satisfies ClickHouseSettings;
