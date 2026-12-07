import type { RunInfo, Summary } from "./schema.ts";

export const usd = (n: number | null | undefined, digits = 4) =>
  n === null || n === undefined ? "n/a" : `$${n.toFixed(digits)}`;
export const pct = (n: number) => `${(n * 100).toFixed(1)}%`;
const num = (n: number, digits = 1) => n.toFixed(digits);

export function renderSummaryMarkdown(info: RunInfo, s: Summary): string {
  const lines = [
    `# ${info.experiment.id} · ${info.agent} · ${info.model} · ${info.tier}`,
    "",
    `Run \`${info.runId}\` against ${info.langfuse.host} (Langfuse ${info.langfuse.version ?? "?"}` +
      `${info.langfuse.commit ? `, commit ${info.langfuse.commit.slice(0, 12)}` : ""}), ` +
      `${info.cliVersion}, MCP tools ${info.mcp.toolCount} (\`${info.mcp.toolsHash}\`).`,
    "",
    "| Metric | Value |",
    "| --- | --- |",
    `| Accuracy | ${pct(s.accuracy)} (${s.outcomes.correct ?? 0}/${s.attempts}) |`,
    `| Outcomes | ${Object.entries(s.outcomes)
      .map(([k, v]) => `${k} ${v}`)
      .join(", ")} |`,
    `| Total cost | ${usd(s.totalCostUsd, 3)} |`,
    `| Cost per correct | ${usd(s.costPerCorrectUsd)} |`,
    `| Cost per attempt p50 / p90 | ${usd(s.costPerAttemptUsd.p50)} / ${usd(s.costPerAttemptUsd.p90)} |`,
    `| Tokens in / out / cache read / cache write | ${s.tokens.input} / ${s.tokens.output} / ${s.tokens.cacheRead} / ${s.tokens.cacheWrite} |`,
    `| MCP calls per attempt | ${num(s.mcpCalls.mean)} |`,
    `| MCP response bytes per attempt | ${Math.round(s.mcpBytes.mean)} |`,
    `| MCP tool errors | ${s.toolErrors} |`,
    `| Non-MCP tool calls | ${s.nonMcpToolCalls} |`,
    `| Wall time p50 / p90 | ${num(s.wallTimeS.p50)}s / ${num(s.wallTimeS.p90)}s |`,
    "",
    "## MCP calls by tool (mean per attempt)",
    "",
    "| Tool | Calls |",
    "| --- | --- |",
    ...Object.entries(s.mcpCalls.byTool).map(
      ([t, n]) => `| ${t} | ${num(n, 2)} |`,
    ),
    "",
    "## Questions",
    "",
    "| Question | Category | Correct | Outcomes | Mean cost | Mean MCP calls |",
    "| --- | --- | --- | --- | --- | --- |",
    ...s.byQuestion.map(
      (q) =>
        `| ${q.questionId} | ${q.category} | ${q.correct}/${q.attempts} | ${q.outcomes.join(", ")} | ${usd(q.meanCostUsd)} | ${num(q.meanMcpCalls)} |`,
    ),
  ];
  if (info.telemetry) {
    lines.push("", "## Telemetry", "");
    if (info.telemetry.runIdMetadataKey)
      lines.push(
        `- Filter: metadata \`${info.telemetry.runIdMetadataKey}\` = \`${info.runId}\``,
      );
    if (info.telemetry.tracesUrl)
      lines.push(`- Traces: ${info.telemetry.tracesUrl}`);
    if (info.telemetry.experimentUrl)
      lines.push(`- Dataset run: ${info.telemetry.experimentUrl}`);
  }
  return lines.join("\n") + "\n";
}
