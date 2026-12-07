import type { Attempt, RunInfo, Summary } from "./schema.ts";
import { pct, usd } from "./markdown.ts";
import { readAttempts, readRunInfo, summarize } from "./summarize.ts";

export interface CompareOptions {
  /** Allowed relative increase of cost per correct answer before failing. */
  maxCostIncrease: number;
  /** Allowed absolute accuracy drop (0 = any drop fails). */
  maxAccuracyDrop: number;
}

export interface CompareResult {
  markdown: string;
  regressions: string[];
}

/** Runs are only comparable when they measure the same thing on the same data. */
function comparabilityErrors(base: RunInfo, head: RunInfo): string[] {
  const errors: string[] = [];
  const check = (label: string, a: unknown, b: unknown) => {
    if (a !== b) errors.push(`${label} differs: ${String(a)} vs ${String(b)}`);
  };
  check("experiment", base.experiment.id, head.experiment.id);
  check("experiment version", base.experiment.version, head.experiment.version);
  check("tier", base.tier, head.tier);
  check("cohort", base.cohortHash, head.cohortHash);
  check("agent", base.agent, head.agent);
  check("model", base.model, head.model);
  return errors;
}

function questionOutcomes(attempts: Attempt[]): Map<string, string> {
  const m = new Map<string, Attempt[]>();
  for (const a of attempts)
    m.set(a.questionId, [...(m.get(a.questionId) ?? []), a]);
  return new Map(
    [...m.entries()].map(([q, as]) => [
      q,
      `${as.filter((a) => a.outcome === "correct").length}/${as.length}`,
    ]),
  );
}

function delta(
  a: number | null,
  b: number | null,
  fmt: (n: number) => string,
): string {
  if (a === null || b === null) return "n/a";
  const d = b - a;
  const rel =
    a !== 0
      ? ` (${d >= 0 ? "+" : ""}${((d / Math.abs(a)) * 100).toFixed(1)}%)`
      : "";
  return `${d >= 0 ? "+" : ""}${fmt(d)}${rel}`;
}

export function compareRuns(
  baseDir: string,
  headDir: string,
  opts: CompareOptions,
): CompareResult {
  const baseInfo = readRunInfo(baseDir);
  const headInfo = readRunInfo(headDir);
  const errors = comparabilityErrors(baseInfo, headInfo);
  if (errors.length) {
    throw new Error(`Runs are not comparable:\n  ${errors.join("\n  ")}`);
  }
  const baseAttempts = readAttempts(baseDir);
  const headAttempts = readAttempts(headDir);
  const base: Summary = summarize(baseInfo.runId, baseAttempts);
  const head: Summary = summarize(headInfo.runId, headAttempts);

  const regressions: string[] = [];
  if (head.accuracy < base.accuracy - opts.maxAccuracyDrop) {
    regressions.push(
      `accuracy dropped from ${pct(base.accuracy)} to ${pct(head.accuracy)}`,
    );
  }
  if (
    base.costPerCorrectUsd !== null &&
    head.costPerCorrectUsd !== null &&
    head.costPerCorrectUsd > base.costPerCorrectUsd * (1 + opts.maxCostIncrease)
  ) {
    regressions.push(
      `cost per correct rose from ${usd(base.costPerCorrectUsd)} to ${usd(head.costPerCorrectUsd)} ` +
        `(limit +${(opts.maxCostIncrease * 100).toFixed(0)}%)`,
    );
  }
  if (
    base.costPerCorrectUsd !== null &&
    head.costPerCorrectUsd === null &&
    head.attempts > 0
  ) {
    regressions.push("head has no correct answers or unknown cost");
  }

  const bq = questionOutcomes(baseAttempts);
  const hq = questionOutcomes(headAttempts);
  const ids = [...new Set([...bq.keys(), ...hq.keys()])];
  const changed = ids.filter((id) => bq.get(id) !== hq.get(id));
  const same = ids.filter((id) => bq.get(id) === hq.get(id));

  const md = [
    `## MCP benchmark: ${headInfo.experiment.id} · ${headInfo.agent} · ${headInfo.model} · ${headInfo.tier}`,
    "",
    `Base \`${baseInfo.runId}\` (${baseInfo.langfuse.commit?.slice(0, 12) ?? baseInfo.langfuse.version ?? "?"}, tools \`${baseInfo.mcp.toolsHash}\`) → ` +
      `head \`${headInfo.runId}\` (${headInfo.langfuse.commit?.slice(0, 12) ?? headInfo.langfuse.version ?? "?"}, tools \`${headInfo.mcp.toolsHash}\`)`,
    "",
    "| Metric | Base | Head | Δ |",
    "| --- | --- | --- | --- |",
    `| Accuracy | ${pct(base.accuracy)} | ${pct(head.accuracy)} | ${delta(base.accuracy * 100, head.accuracy * 100, (n) => `${n.toFixed(1)}pp`)} |`,
    `| Cost per correct | ${usd(base.costPerCorrectUsd)} | ${usd(head.costPerCorrectUsd)} | ${delta(base.costPerCorrectUsd, head.costPerCorrectUsd, (n) => usd(n))} |`,
    `| Total cost | ${usd(base.totalCostUsd, 3)} | ${usd(head.totalCostUsd, 3)} | ${delta(base.totalCostUsd, head.totalCostUsd, (n) => usd(n, 3))} |`,
    `| MCP calls / attempt | ${base.mcpCalls.mean.toFixed(1)} | ${head.mcpCalls.mean.toFixed(1)} | ${delta(base.mcpCalls.mean, head.mcpCalls.mean, (n) => n.toFixed(1))} |`,
    `| MCP bytes / attempt | ${Math.round(base.mcpBytes.mean)} | ${Math.round(head.mcpBytes.mean)} | ${delta(base.mcpBytes.mean, head.mcpBytes.mean, (n) => String(Math.round(n)))} |`,
    `| Wall time p50 | ${base.wallTimeS.p50.toFixed(0)}s | ${head.wallTimeS.p50.toFixed(0)}s | ${delta(base.wallTimeS.p50, head.wallTimeS.p50, (n) => `${n.toFixed(0)}s`)} |`,
    `| Tool errors | ${base.toolErrors} | ${head.toolErrors} | ${delta(base.toolErrors, head.toolErrors, (n) => String(n))} |`,
    "",
    "### Questions (changed first)",
    "",
    "| Question | Base correct | Head correct |",
    "| --- | --- | --- |",
    ...[...changed, ...same].map(
      (id) =>
        `| ${changed.includes(id) ? "**" + id + "**" : id} | ${bq.get(id) ?? "-"} | ${hq.get(id) ?? "-"} |`,
    ),
    "",
    regressions.length
      ? `**Regressions:** ${regressions.join("; ")}`
      : "No regressions beyond the thresholds.",
  ].join("\n");
  return { markdown: md + "\n", regressions };
}
