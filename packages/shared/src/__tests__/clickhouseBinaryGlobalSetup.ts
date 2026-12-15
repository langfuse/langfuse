import {
  clickhouseFormatAvailable,
  clickhouseLocalAvailable,
} from "../server/repositories/__tests__/goldenHarness";

/**
 * Announces skipped golden/parity suites once per run. Per-suite warnings are
 * hidden by `silent: "passed-only"`; global setup runs in the main process, so
 * its output survives. `REQUIRE_CLICKHOUSE_BIN=1` turns the banner into a
 * failure (CI's golden step sets it).
 */
export default function setup(): void {
  const missing = [
    clickhouseFormatAvailable() ? null : "`clickhouse format`",
    clickhouseLocalAvailable() ? null : "`clickhouse local`",
  ].filter((probe): probe is string => probe !== null);
  if (missing.length === 0) return;

  const message = [
    `${missing.join(" and ")} unavailable: the golden/parity suites that need it are SKIPPED.`,
    "Install the clickhouse binary at CI's pinned version (26.8.36.3, see .github/workflows/pipeline.yml)",
    "or point CLICKHOUSE_BIN at it, then run: pnpm --filter @langfuse/shared run test .golden.test",
  ].join("\n");

  if (process.env.REQUIRE_CLICKHOUSE_BIN === "1") {
    throw new Error(
      `REQUIRE_CLICKHOUSE_BIN=1 requires a usable clickhouse binary: ${message}`,
    );
  }
  console.warn(`\n${"=".repeat(80)}\n${message}\n${"=".repeat(80)}\n`);
}
