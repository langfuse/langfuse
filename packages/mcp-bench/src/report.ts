import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

/** One finished Harbor trial, reduced to what the report and the gate need. */
interface TrialRow {
  task: string;
  agent: string;
  model: string;
  agentVersion: string;
  correct: number;
  answerParsed: number;
  mcpCalls: number;
  costUsd: number | null;
  durationS: number | null;
  error?: string;
}

interface GroupStats {
  key: string;
  trials: number;
  correct: number;
  accuracy: number;
  /** Null when any trial recorded no cost (e.g. the nop agent). */
  costUsd: number | null;
  /** Total cost divided by correct answers; null when nothing was correct or the cost is unknown. */
  costPerCorrect: number | null;
  meanDurationS: number | null;
  meanMcpCalls: number;
  errors: number;
}

const seconds = (t?: { started_at?: string; finished_at?: string } | null) =>
  t?.started_at && t?.finished_at
    ? (Date.parse(t.finished_at) - Date.parse(t.started_at)) / 1000
    : null;

/** Rows from every trial directory (one holding a trial result.json) under a job. */
function readTrials(jobDir: string): TrialRow[] {
  if (!existsSync(jobDir)) throw new Error(`No Harbor job at ${jobDir}`);
  const rows: TrialRow[] = [];
  for (const name of readdirSync(jobDir).sort()) {
    const dir = join(jobDir, name);
    const file = join(dir, "result.json");
    if (!statSync(dir).isDirectory() || !existsSync(file)) continue;
    const r = JSON.parse(readFileSync(file, "utf8"));
    if (!r.trial_name) continue;
    const rewards: Record<string, number> = r.verifier_result?.rewards ?? {};
    rows.push({
      task: String(r.task_name),
      agent: String(r.agent_info?.name ?? "unknown"),
      model: String(r.agent_info?.model_info?.name ?? "unknown"),
      agentVersion: String(r.agent_info?.version ?? "unknown"),
      correct: Number(rewards.correct ?? 0),
      answerParsed: Number(rewards.answer_parsed ?? 0),
      mcpCalls: Number(rewards.mcp_calls ?? 0),
      costUsd:
        typeof r.agent_result?.cost_usd === "number"
          ? r.agent_result.cost_usd
          : null,
      durationS: seconds(r.agent_execution),
      error: r.exception_info?.exception_type,
    });
  }
  return rows;
}

const groupKey = (r: TrialRow) => `${r.agent} · ${r.model}`;

function groupStats(rows: TrialRow[]): GroupStats[] {
  const groups = new Map<string, TrialRow[]>();
  for (const row of rows) {
    const key = groupKey(row);
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return [...groups.entries()].map(([key, group]) => {
    const correct = group.reduce((s, r) => s + r.correct, 0);
    const costUsd = group.every((r) => r.costUsd !== null)
      ? group.reduce((s, r) => s + r.costUsd!, 0)
      : null;
    const durations = group
      .map((r) => r.durationS)
      .filter((d): d is number => d !== null);
    return {
      key,
      trials: group.length,
      correct,
      accuracy: group.length > 0 ? correct / group.length : 0,
      costUsd,
      costPerCorrect:
        costUsd !== null && correct > 0 ? costUsd / correct : null,
      meanDurationS:
        durations.length > 0
          ? durations.reduce((a, b) => a + b, 0) / durations.length
          : null,
      meanMcpCalls:
        group.length > 0
          ? group.reduce((s, r) => s + r.mcpCalls, 0) / group.length
          : 0,
      errors: group.filter((r) => r.error).length,
    };
  });
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const usd = (x: number | null) => (x === null ? "n/a" : `$${x.toFixed(4)}`);
const num = (x: number | null, digits = 1) =>
  x === null ? "n/a" : x.toFixed(digits);

/** Markdown summary of one job: one row per agent and model, then accuracy per task. */
export function reportJob(jobDir: string): string {
  const rows = readTrials(jobDir);
  const lines = [
    `## ${jobDir}`,
    "",
    "| Agent · model | Trials | Accuracy | Cost | Cost per correct | Mean time (s) | Mean MCP calls | Errors |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
    ...groupStats(rows).map(
      (g) =>
        `| ${g.key} | ${g.trials} | ${pct(g.accuracy)} | ${usd(g.costUsd)} | ${usd(g.costPerCorrect)} | ${num(g.meanDurationS)} | ${num(g.meanMcpCalls)} | ${g.errors} |`,
    ),
    "",
    "| Task | Correct |",
    "| --- | --- |",
  ];
  const byTask = new Map<string, TrialRow[]>();
  for (const row of rows)
    byTask.set(row.task, [...(byTask.get(row.task) ?? []), row]);
  for (const [task, group] of [...byTask.entries()].sort()) {
    const correct = group.reduce((s, r) => s + r.correct, 0);
    lines.push(`| ${task} | ${correct}/${group.length} |`);
  }
  return lines.join("\n");
}

export interface GateResult {
  markdown: string;
  regressions: string[];
}

/**
 * Compare two jobs per agent and model. A regression is an accuracy drop of
 * more than `maxAccuracyDrop` (absolute) or a rise in cost per correct
 * answer of more than `maxCostIncrease` (relative).
 */
export function gate(
  baseDir: string,
  headDir: string,
  opts: { maxAccuracyDrop: number; maxCostIncrease: number },
): GateResult {
  const base = new Map(groupStats(readTrials(baseDir)).map((g) => [g.key, g]));
  const head = groupStats(readTrials(headDir));
  const regressions: string[] = [];
  const lines = [
    `Base ${baseDir}, head ${headDir}`,
    "",
    "| Agent · model | Accuracy | Cost per correct | Mean MCP calls |",
    "| --- | --- | --- | --- |",
  ];
  for (const h of head) {
    const b = base.get(h.key);
    if (!b) {
      lines.push(
        `| ${h.key} | ${pct(h.accuracy)} (new) | ${usd(h.costPerCorrect)} | ${num(h.meanMcpCalls)} |`,
      );
      continue;
    }
    if (b.accuracy - h.accuracy > opts.maxAccuracyDrop) {
      regressions.push(
        `${h.key}: accuracy ${pct(b.accuracy)} -> ${pct(h.accuracy)}`,
      );
    }
    if (
      b.costPerCorrect !== null &&
      h.costUsd !== null &&
      (h.costPerCorrect === null ||
        h.costPerCorrect > b.costPerCorrect * (1 + opts.maxCostIncrease))
    ) {
      regressions.push(
        `${h.key}: cost per correct ${usd(b.costPerCorrect)} -> ${usd(h.costPerCorrect)}`,
      );
    }
    lines.push(
      `| ${h.key} | ${pct(b.accuracy)} -> ${pct(h.accuracy)} | ${usd(b.costPerCorrect)} -> ${usd(h.costPerCorrect)} | ${num(b.meanMcpCalls)} -> ${num(h.meanMcpCalls)} |`,
    );
  }
  lines.push(
    "",
    regressions.length > 0
      ? `Regressions:\n${regressions.map((r) => `- ${r}`).join("\n")}`
      : "No regressions.",
  );
  return { markdown: lines.join("\n"), regressions };
}
