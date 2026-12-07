import { getActiveTraceId } from "@langfuse/tracing";
import { execFile } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { hostname, tmpdir } from "node:os";
import { basename, join } from "node:path";
import { promisify } from "node:util";
import { runFlagsToArgv, type RunFlags } from "../config/flags.ts";
import {
  baseUrl,
  basicAuth,
  inBenchContainer,
  loadTarget,
  projectKeys,
  projectSlug,
  TELEMETRY_PROJECT,
  type Target,
} from "../config/targets.ts";
import {
  datasetName,
  dataProjectName,
  loadExperiment,
} from "../experiment/registry.ts";
import type { Experiment, Question } from "../experiment/types.ts";
import { listMcpTools, mcpUrl, toolsHash } from "../mcp.ts";
import { ensureDir, paths } from "../paths.ts";
import { resolveCost } from "../pricing.ts";
import {
  Attempt,
  RunInfo,
  SCHEMA_VERSION,
  type Outcome,
} from "../report/schema.ts";
import { writeSummary } from "../report/summarize.ts";
import { readFixture, type Fixture } from "../seed/manifest.ts";
import { PublicApi } from "../seed/public-api.ts";
import { countsMatch, describeCounts, liveCounts } from "../seed/verify.ts";
import { compose } from "../stack.ts";
import {
  attemptScores,
  recordAgentTrace,
  RUN_ID_METADATA_KEY,
  runTracesUrl,
  tagAttemptTrace,
} from "../telemetry/attempt.ts";
import {
  createTelemetry,
  hasTelemetryProject,
  type Telemetry,
} from "../telemetry/client.ts";
import { datasetItemId, upsertDataset } from "../telemetry/dataset.ts";
import { agents } from "./agents/index.ts";
import type { AgentAdapter } from "./agents/types.ts";
import { parseAnswer } from "./answer.ts";
import { execAgent } from "./exec.ts";
import { buildPrompt } from "./prompt.ts";

const exec = promisify(execFile);

interface PlannedAttempt {
  question: Question<unknown>;
  repeat: number;
  prompt: string;
  expected: unknown;
}

interface RunContext {
  runId: string;
  runDir: string;
  adapter: AgentAdapter;
  model: string;
  flags: RunFlags;
  target: Target;
  experiment: Experiment;
}

export async function cliVersion(adapter: AgentAdapter): Promise<string> {
  try {
    const { stdout } = await exec(adapter.binary, ["--version"], {
      timeout: 20_000,
    });
    return stdout.trim().split("\n")[0] ?? "unknown";
  } catch {
    throw new Error(`${adapter.binary} is not installed or not on PATH`);
  }
}

function timestampSlug(d: Date): string {
  return d.toISOString().replace(/[-:]/g, "").replace(/\..+/, "Z");
}

/** Entry point of `pnpm --filter @repo/mcp-bench cli run`. */
export async function run(
  flags: RunFlags,
  log: (msg: string) => void,
): Promise<string> {
  const target = loadTarget(flags.target);
  const runner =
    flags.runner ??
    (target.name === "local" && !inBenchContainer() ? "docker" : "host");
  if (runner === "docker" && !inBenchContainer())
    return runInContainer(flags, log);

  const { experiment, hash } = await loadExperiment(flags.experiment);
  const adapter = agents[flags.agent];
  const model = flags.model ?? adapter.defaultModel;

  // 1. The data project must hold exactly the seed recorded in the fixture.
  const fixture = readFixture(target.name, experiment.id);
  if (!fixture)
    throw new Error(
      `No seed fixture for ${target.name}/${experiment.id}. Run \`pnpm --filter @repo/mcp-bench cli seed\` first.`,
    );
  checkFixture(fixture, experiment, hash, flags, log);
  const dataKeys = projectKeys(target, dataProjectName(experiment));
  const api = new PublicApi(baseUrl(target), dataKeys);
  const window = {
    fromMs: Date.parse(fixture.window.from),
    toMs: Date.parse(fixture.window.to),
  };
  if (!flags.skipVerify) {
    const live = await liveCounts(api, window);
    if (!countsMatch(fixture.counts, live)) {
      throw new Error(
        `Data project does not match the seed fixture; refusing to run.\n` +
          `  fixture: ${describeCounts(fixture.counts)}\n  live:    ${describeCounts(live)}\n` +
          `Re-seed (\`pnpm --filter @repo/mcp-bench cli seed --tier ${fixture.tier}\`) or reset the target.`,
      );
    }
  }

  // 2. Cohort and expected answers, computed from the raw source data.
  const data = await experiment.load(flags.tier, log);
  if (experiment.cohortHash(data) !== fixture.cohortHash) {
    throw new Error(
      "Cohort hash differs from the seeded fixture; re-seed before running.",
    );
  }
  const questions = experiment.questions.filter(
    (q) =>
      q.tiers.includes(flags.tier) &&
      (flags.question.length === 0 || flags.question.includes(q.id)),
  );
  if (questions.length === 0) throw new Error("No questions selected.");
  const unknown = flags.question.filter(
    (id) => !experiment.questions.some((q) => q.id === id),
  );
  if (unknown.length)
    throw new Error(`Unknown question(s): ${unknown.join(", ")}`);
  const promptCtx = {
    experimentContext: experiment.context,
    window: fixture.window,
  };

  // 3. Fingerprint the environment.
  const [tools, version, health] = await Promise.all([
    listMcpTools(baseUrl(target), dataKeys),
    cliVersion(adapter),
    api.health().catch(() => undefined),
  ]);
  const auth = await adapter.authStatus();
  if (!auth.ok)
    throw new Error(`${adapter.id} is not authenticated: ${auth.detail}`);

  // 4. Run directory (new or resumed).
  const startedAt = new Date();
  const runDir = flags.resume
    ? existsSync(flags.resume)
      ? flags.resume
      : join(paths.results, flags.resume)
    : join(
        paths.results,
        `${timestampSlug(startedAt)}_${experiment.id}_${adapter.id}_${flags.tier}`,
      );
  const runId = basename(runDir);
  ensureDir(join(runDir, "transcripts"));
  const attemptsFile = join(runDir, "attempts.jsonl");
  const done = new Set<string>();
  if (flags.resume) {
    const prev = RunInfo.parse(
      JSON.parse(readFileSync(join(runDir, "run.json"), "utf8")),
    );
    if (
      prev.agent !== adapter.id ||
      prev.model !== model ||
      prev.tier !== flags.tier ||
      prev.experiment.version !== experiment.version
    ) {
      throw new Error(
        "Resume target was produced with a different agent, model, tier or experiment version.",
      );
    }
    if (existsSync(attemptsFile)) {
      for (const line of readFileSync(attemptsFile, "utf8")
        .split("\n")
        .filter(Boolean)) {
        const a = Attempt.parse(JSON.parse(line));
        done.add(`${a.questionId}#${a.repeat}`);
      }
    }
    log(`Resuming ${runId}: ${done.size} attempts already recorded.`);
  }

  const telemetry: Telemetry | undefined =
    flags.telemetry && hasTelemetryProject(target)
      ? createTelemetry(target)
      : undefined;
  if (flags.telemetry && !telemetry)
    log("No telemetry project keys on this target; telemetry disabled.");
  const telemetryProjectId = telemetry
    ? (target.projects[projectSlug(TELEMETRY_PROJECT)]?.projectId ??
      (
        await new PublicApi(
          baseUrl(target),
          projectKeys(target, TELEMETRY_PROJECT),
        ).project()
      ).id)
    : undefined;
  const tracesUrl = telemetryProjectId
    ? runTracesUrl(target.host, telemetryProjectId, runId)
    : null;

  const runInfo: RunInfo = {
    schemaVersion: SCHEMA_VERSION,
    runId,
    target: target.name,
    experiment: { id: experiment.id, version: experiment.version, hash },
    tier: flags.tier,
    cohortHash: fixture.cohortHash,
    anchor: fixture.anchor,
    source: fixture.source,
    agent: adapter.id,
    cliVersion: version,
    model,
    langfuse: {
      host: target.host,
      version: health?.version ?? null,
      commit: flags.langfuseCommit ?? target.commit ?? null,
      dataProjectId: fixture.projectId,
    },
    mcp: { toolsHash: toolsHash(tools), toolCount: tools.length },
    runner: {
      mode: inBenchContainer() ? "docker" : "host",
      hostname: hostname(),
    },
    settings: {
      repeats: flags.repeats,
      timeoutS: flags.timeoutS,
      maxTurns: flags.maxTurns,
      concurrency: flags.concurrency,
    },
    questions: questions.map((q) => q.id),
    telemetry: telemetry
      ? {
          datasetName: datasetName(experiment),
          runName: runId,
          experimentUrl: null,
          runIdMetadataKey: RUN_ID_METADATA_KEY,
          tracesUrl,
        }
      : null,
    startedAt: startedAt.toISOString(),
    endedAt: null,
  };
  const writeRunInfo = () =>
    writeFileSync(
      join(runDir, "run.json"),
      JSON.stringify(runInfo, null, 2) + "\n",
    );
  writeRunInfo();

  const planned: PlannedAttempt[] = [];
  for (const question of questions) {
    const prompt = buildPrompt(question, data, promptCtx);
    const expected = question.answer(data);
    for (let repeat = 0; repeat < flags.repeats; repeat++) {
      if (!done.has(`${question.id}#${repeat}`))
        planned.push({ question, repeat, prompt, expected });
    }
  }
  log(
    `Run ${runId}: ${questions.length} questions × ${flags.repeats} repeats, ${planned.length} attempts to go ` +
      `(${adapter.id} ${version}, model ${model}, MCP tools ${tools.length} / ${runInfo.mcp.toolsHash}).`,
  );
  const logTelemetry = () => {
    if (!runInfo.telemetry) return;
    log(
      `Telemetry: filter traces by metadata ${RUN_ID_METADATA_KEY} = ${runId}` +
        (tracesUrl ? `\n  ${tracesUrl}` : ""),
    );
  };
  logTelemetry();

  const ctx: RunContext = {
    runId,
    runDir,
    adapter,
    model,
    flags,
    target,
    experiment,
  };
  const record = (a: Attempt) => {
    appendFileSync(attemptsFile, JSON.stringify(a) + "\n");
    log(
      `  ${a.questionId} #${a.repeat}: ${a.outcome}` +
        ` (${a.mcpCalls} MCP calls, ${a.wallTimeS.toFixed(0)}s, ${a.costUsd === null ? "cost ?" : `$${a.costUsd.toFixed(4)}`})` +
        (a.gradeDetail ? ` — ${a.gradeDetail.slice(0, 160)}` : "") +
        (a.parseError ? ` — ${a.parseError}` : "") +
        (a.error ? ` — ${a.error.slice(0, 160)}` : ""),
    );
  };

  try {
    if (telemetry) {
      const name = datasetName(experiment);
      await upsertDataset({
        langfuse: telemetry.langfuse,
        name,
        experiment,
        tier: flags.tier,
        items: questions.map((question) => ({
          question,
          prompt: buildPrompt(question, data, promptCtx),
          expected: question.answer(data),
        })),
      });
      const dataset = await telemetry.langfuse.dataset.get(name);
      const items = new Map(dataset.items.map((i) => [i.id, i]));
      const result = await telemetry.langfuse.experiment.run({
        name,
        runName: runId,
        description: `${adapter.id} ${model} on ${experiment.id} (${flags.tier})`,
        metadata: {
          [RUN_ID_METADATA_KEY]: runId,
          agent: adapter.id,
          model,
          cliVersion: version,
          langfuseCommit: runInfo.langfuse.commit,
          langfuseVersion: runInfo.langfuse.version,
          mcpToolsHash: runInfo.mcp.toolsHash,
          tier: flags.tier,
          experimentVersion: experiment.version,
          experimentHash: hash,
        },
        maxConcurrency: flags.concurrency,
        data: planned.map((p) => {
          const item = items.get(
            datasetItemId(experiment, p.question, flags.tier),
          );
          if (!item)
            throw new Error(`Dataset item missing for ${p.question.id}`);
          return {
            ...item,
            metadata: { ...(item.metadata as object), repeat: p.repeat },
          };
        }),
        task: async (item) => {
          const meta = item.metadata as { questionId: string; repeat: number };
          const p = planned.find(
            (x) =>
              x.question.id === meta.questionId && x.repeat === meta.repeat,
          )!;
          tagAttemptTrace({
            runId,
            tags: [adapter.id, model, flags.tier, p.question.category],
          });
          const { attempt, trace } = await runAttempt(ctx, p);
          if (trace) recordAgentTrace(trace, model);
          attempt.traceId = getActiveTraceId() ?? null;
          record(attempt);
          return {
            outcome: attempt.outcome,
            answer: attempt.answer,
            parseError: attempt.parseError,
            error: attempt.error,
            costUsd: attempt.costUsd,
            mcpCalls: attempt.mcpCalls,
            _attempt: attempt,
          };
        },
        evaluators: [
          async ({ output }) =>
            attemptScores((output as { _attempt: Attempt })._attempt),
        ],
      });
      runInfo.telemetry = {
        ...runInfo.telemetry!,
        experimentUrl: result.experimentUrl ?? null,
      };
    } else {
      let next = 0;
      const worker = async () => {
        while (next < planned.length) {
          const p = planned[next++]!;
          record((await runAttempt(ctx, p)).attempt);
        }
      };
      await Promise.all(
        Array.from(
          { length: Math.min(flags.concurrency, planned.length) },
          worker,
        ),
      );
    }
  } finally {
    runInfo.endedAt = new Date().toISOString();
    writeRunInfo();
    await telemetry?.shutdown();
  }

  const summary = writeSummary(runDir);
  log(
    `Done: accuracy ${(summary.accuracy * 100).toFixed(1)}% over ${summary.attempts} attempts, ` +
      `total ${summary.totalCostUsd === null ? "cost unknown" : `$${summary.totalCostUsd.toFixed(3)}`}.`,
  );
  logTelemetry();
  if (runInfo.telemetry?.experimentUrl)
    log(`  dataset run: ${runInfo.telemetry.experimentUrl}`);
  log(`Results: ${runDir}`);
  return runDir;
}

function checkFixture(
  fixture: Fixture,
  experiment: Experiment,
  hash: string,
  flags: RunFlags,
  log: (m: string) => void,
) {
  if (fixture.tier !== flags.tier) {
    throw new Error(
      `Target is seeded with tier "${fixture.tier}", not "${flags.tier}". Seed the tier first.`,
    );
  }
  if (fixture.experiment.version !== experiment.version) {
    throw new Error(
      `Seed was made by experiment version ${fixture.experiment.version}, current is ${experiment.version}. Re-seed.`,
    );
  }
  if (fixture.experiment.hash !== hash) {
    log(
      `Warning: experiment sources changed since seeding (${fixture.experiment.hash} → ${hash}).`,
    );
  }
}

async function runAttempt(ctx: RunContext, p: PlannedAttempt) {
  const { adapter, model, flags, target, experiment } = ctx;
  const workdir = mkdtempSync(join(tmpdir(), "mcp-bench-"));
  const transcript = join(
    "transcripts",
    `${p.question.id}__r${p.repeat}.jsonl`,
  );
  const started = new Date();
  try {
    const keys = projectKeys(target, dataProjectName(experiment));
    const spec = adapter.command({
      prompt: p.prompt,
      model,
      mcpUrl: mcpUrl(baseUrl(target)),
      mcpAuthorization: basicAuth(keys),
      workdir,
    });
    const res = await execAgent({
      adapter,
      spec,
      cwd: workdir,
      timeoutMs: flags.timeoutS * 1000,
      maxTurns: flags.maxTurns,
    });
    writeFileSync(
      join(ctx.runDir, transcript),
      [
        JSON.stringify({
          type: "mcp-bench.prompt",
          prompt: p.prompt,
          expected: p.expected,
        }),
        ...res.events.map((e) => JSON.stringify({ t: e.t, ...e.data })),
        JSON.stringify({
          type: "mcp-bench.stderr",
          stderr: res.stderr.slice(-20_000),
          exitCode: res.exitCode,
        }),
      ].join("\n") + "\n",
    );
    const trace = res.trace;
    const parsed = parseAnswer(trace.finalText, p.question.answerSchema);
    let outcome: Outcome;
    let gradeDetail: string | null = null;
    if (res.stopReason === "timeout") outcome = "timeout";
    else if (res.stopReason === "max_turns") outcome = "max_turns";
    else if (parsed.ok) {
      const grade = p.question.grade(p.expected, parsed.value);
      outcome = grade.correct ? "correct" : "incorrect";
      gradeDetail = grade.detail ?? null;
    } else if (trace.error && !trace.finalText) outcome = "error";
    else outcome = "unparseable";

    const byTool: Record<string, number> = {};
    for (const c of trace.mcpCalls) byTool[c.tool] = (byTool[c.tool] ?? 0) + 1;
    const cost = resolveCost(
      trace.model ?? model,
      trace.usage,
      trace.cliCostUsd,
    );
    const attempt: Attempt = {
      schemaVersion: SCHEMA_VERSION,
      runId: ctx.runId,
      questionId: p.question.id,
      category: p.question.category,
      repeat: p.repeat,
      outcome,
      expected: p.expected,
      answer: parsed.ok ? parsed.value : null,
      gradeDetail,
      parseError: parsed.ok ? null : parsed.reason,
      error:
        trace.error ??
        (res.exitCode
          ? `exit code ${res.exitCode}: ${res.stderr.slice(-300)}`
          : null),
      model: trace.model ?? model,
      usage: trace.usage,
      ...cost,
      numTurns: trace.numTurns,
      turnsSource: trace.turnsSource,
      mcpCalls: trace.mcpCalls.length,
      mcpCallsByTool: byTool,
      mcpBytes: trace.mcpCalls.reduce((s, c) => s + c.responseBytes, 0),
      toolErrors: trace.mcpCalls.filter((c) => !c.ok).length,
      nonMcpToolCalls: trace.nonMcpToolCalls,
      wallTimeS: (res.endedAt - res.startedAt) / 1000,
      startedAt: new Date(res.startedAt).toISOString(),
      endedAt: new Date(res.endedAt).toISOString(),
      exitCode: res.exitCode,
      traceId: null,
      transcript,
    };
    return { attempt, trace };
  } catch (err) {
    const now = new Date();
    const attempt: Attempt = {
      schemaVersion: SCHEMA_VERSION,
      runId: ctx.runId,
      questionId: p.question.id,
      category: p.question.category,
      repeat: p.repeat,
      outcome: "error",
      expected: p.expected,
      answer: null,
      gradeDetail: null,
      parseError: null,
      error: String(err instanceof Error ? err.message : err),
      model,
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      costUsd: null,
      costSource: "unknown",
      numTurns: 0,
      turnsSource: "estimated",
      mcpCalls: 0,
      mcpCallsByTool: {},
      mcpBytes: 0,
      toolErrors: 0,
      nonMcpToolCalls: [],
      wallTimeS: (now.getTime() - started.getTime()) / 1000,
      startedAt: started.toISOString(),
      endedAt: now.toISOString(),
      exitCode: null,
      traceId: null,
      transcript,
    };
    return { attempt, trace: undefined };
  } finally {
    rmSync(workdir, { recursive: true, force: true });
  }
}

/** `--runner docker`: re-execute this run inside the bench container. */
async function runInContainer(
  flags: RunFlags,
  log: (msg: string) => void,
): Promise<string> {
  const keyEnv = ["ANTHROPIC_API_KEY", "OPENAI_API_KEY"].filter(
    (k) => process.env[k],
  );
  if (keyEnv.length === 0) {
    throw new Error(
      "The docker runner needs ANTHROPIC_API_KEY (claude-code) or OPENAI_API_KEY (codex) in the environment. " +
        "Use --runner host to use the CLIs logged in on this machine.",
    );
  }
  log(`Running inside the bench container (passing ${keyEnv.join(", ")}).`);
  const code = await compose([
    "run",
    "--rm",
    "--build",
    ...keyEnv.flatMap((k) => ["-e", k]),
    "bench",
    "run",
    ...runFlagsToArgv(flags),
    "--runner",
    "host",
  ]);
  if (code !== 0) throw new Error(`bench container exited with ${code}`);
  return paths.results;
}
