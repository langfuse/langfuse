import { sleep } from "../http.ts";
import type { SeedCounts } from "./otlp.ts";
import { metricValue, type PublicApi } from "./public-api.ts";

/** Margin around the seed window so clock rounding never drops a row. */
const WINDOW_MARGIN_MS = 60 * 60 * 1000;

export async function liveCounts(
  api: PublicApi,
  window: { fromMs: number; toMs: number },
): Promise<SeedCounts> {
  const range = {
    fromTimestamp: new Date(window.fromMs - WINDOW_MARGIN_MS).toISOString(),
    toTimestamp: new Date(window.toMs + WINDOW_MARGIN_MS).toISOString(),
  };
  const [byType, traces, scores] = await Promise.all([
    api.metrics({
      view: "observations",
      dimensions: [{ field: "type" }],
      metrics: [{ measure: "count", aggregation: "count" }],
      ...range,
    }),
    api.metrics({
      view: "observations",
      metrics: [{ measure: "traceId", aggregation: "uniq" }],
      ...range,
    }),
    api.metrics({
      view: "scores-numeric",
      metrics: [{ measure: "count", aggregation: "count" }],
      ...range,
    }),
  ]);
  const observationsByType: Record<string, number> = {};
  for (const row of byType) {
    const type = String(row.type ?? "unknown").toLowerCase();
    observationsByType[type] = metricValue(row, "count");
  }
  return {
    traces: traces[0] ? metricValue(traces[0], "traceId") : 0,
    observations: Object.values(observationsByType).reduce((a, b) => a + b, 0),
    scores: scores[0] ? metricValue(scores[0], "count") : 0,
    observationsByType,
  };
}

export function countsMatch(expected: SeedCounts, live: SeedCounts): boolean {
  return (
    expected.traces === live.traces &&
    expected.observations === live.observations &&
    expected.scores === live.scores
  );
}

export function describeCounts(c: SeedCounts): string {
  const types = Object.entries(c.observationsByType)
    .sort()
    .map(([k, v]) => `${k}=${v}`)
    .join(" ");
  return `traces=${c.traces} observations=${c.observations} (${types}) scores=${c.scores}`;
}

/** Poll until ingestion has caught up (ingestion is queued and asynchronous). */
export async function waitForCounts(opts: {
  api: PublicApi;
  expected: SeedCounts;
  window: { fromMs: number; toMs: number };
  timeoutMs: number;
  log: (msg: string) => void;
}): Promise<SeedCounts> {
  const deadline = Date.now() + opts.timeoutMs;
  let live: SeedCounts | undefined;
  let lastLine = "";
  while (Date.now() < deadline) {
    live = await liveCounts(opts.api, opts.window);
    if (countsMatch(opts.expected, live)) return live;
    const line = describeCounts(live);
    if (line !== lastLine) opts.log(`  live: ${line}`);
    lastLine = line;
    await sleep(3000);
  }
  throw new Error(
    `Seed did not converge in ${Math.round(opts.timeoutMs / 1000)}s.\n` +
      `  expected: ${describeCounts(opts.expected)}\n` +
      `  live:     ${live ? describeCounts(live) : "(no response)"}`,
  );
}
