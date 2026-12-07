import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Attempt, RunInfo, SCHEMA_VERSION, type Summary } from "./schema.ts";
import { renderSummaryMarkdown } from "./markdown.ts";

export function readAttempts(runDir: string): Attempt[] {
  const file = join(runDir, "attempts.jsonl");
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => Attempt.parse(JSON.parse(l)));
}

export function readRunInfo(runDir: string): RunInfo {
  return RunInfo.parse(
    JSON.parse(readFileSync(join(runDir, "run.json"), "utf8")),
  );
}

function percentile(xs: number[], p: number): number | null {
  if (xs.length === 0) return null;
  const sorted = [...xs].sort((a, b) => a - b);
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1),
  );
  return sorted[idx]!;
}

const mean = (xs: number[]) =>
  xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;

export function summarize(runId: string, attempts: Attempt[]): Summary {
  const outcomes: Record<string, number> = {};
  for (const a of attempts)
    outcomes[a.outcome] = (outcomes[a.outcome] ?? 0) + 1;
  const correct = outcomes.correct ?? 0;
  const costs = attempts.map((a) => a.costUsd);
  const knownCosts = costs.filter((c): c is number => c !== null);
  const totalCost =
    knownCosts.length === costs.length
      ? knownCosts.reduce((a, b) => a + b, 0)
      : null;
  const byTool: Record<string, number> = {};
  for (const a of attempts) {
    for (const [tool, n] of Object.entries(a.mcpCallsByTool))
      byTool[tool] = (byTool[tool] ?? 0) + n;
  }
  const meanByTool = Object.fromEntries(
    Object.entries(byTool)
      .sort((a, b) => b[1] - a[1])
      .map(([k, v]) => [k, attempts.length ? v / attempts.length : 0]),
  );
  const questionIds = [...new Set(attempts.map((a) => a.questionId))];
  return {
    schemaVersion: SCHEMA_VERSION,
    runId,
    attempts: attempts.length,
    outcomes,
    accuracy: attempts.length ? correct / attempts.length : 0,
    totalCostUsd: totalCost,
    costPerCorrectUsd:
      totalCost !== null && correct > 0 ? totalCost / correct : null,
    costPerAttemptUsd: {
      p50: percentile(knownCosts, 50),
      p90: percentile(knownCosts, 90),
    },
    tokens: attempts.reduce(
      (t, a) => ({
        input: t.input + a.usage.input,
        output: t.output + a.usage.output,
        cacheRead: t.cacheRead + a.usage.cacheRead,
        cacheWrite: t.cacheWrite + a.usage.cacheWrite,
      }),
      { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    ),
    mcpCalls: {
      mean: mean(attempts.map((a) => a.mcpCalls)),
      byTool: meanByTool,
    },
    mcpBytes: {
      mean: mean(attempts.map((a) => a.mcpBytes)),
      total: attempts.reduce((s, a) => s + a.mcpBytes, 0),
    },
    wallTimeS: {
      p50:
        percentile(
          attempts.map((a) => a.wallTimeS),
          50,
        ) ?? 0,
      p90:
        percentile(
          attempts.map((a) => a.wallTimeS),
          90,
        ) ?? 0,
    },
    toolErrors: attempts.reduce((s, a) => s + a.toolErrors, 0),
    nonMcpToolCalls: attempts.reduce((s, a) => s + a.nonMcpToolCalls.length, 0),
    byQuestion: questionIds.map((questionId) => {
      const qa = attempts
        .filter((a) => a.questionId === questionId)
        .sort((a, b) => a.repeat - b.repeat);
      const qc = qa.map((a) => a.costUsd);
      return {
        questionId,
        category: qa[0]!.category,
        attempts: qa.length,
        correct: qa.filter((a) => a.outcome === "correct").length,
        outcomes: qa.map((a) => a.outcome),
        meanCostUsd: qc.every((c) => c !== null) ? mean(qc as number[]) : null,
        meanMcpCalls: mean(qa.map((a) => a.mcpCalls)),
      };
    }),
  };
}

/** (Re)write summary.json and summary.md from attempts.jsonl. */
export function writeSummary(runDir: string): Summary {
  const info = readRunInfo(runDir);
  const summary = summarize(info.runId, readAttempts(runDir));
  writeFileSync(
    join(runDir, "summary.json"),
    JSON.stringify(summary, null, 2) + "\n",
  );
  writeFileSync(
    join(runDir, "summary.md"),
    renderSummaryMarkdown(info, summary),
  );
  return summary;
}
