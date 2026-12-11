import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, isAbsolute, join, relative, resolve } from "node:path";
import { loadExperiment } from "../experiment/registry.ts";
import type { Tier } from "../experiment/types.ts";
import { listMcpTools, toolsHash } from "../mcp.ts";
import { PACKAGE_ROOT, paths } from "../paths.ts";
import { reportJob } from "../report.ts";
import { PublicApi } from "../seed/public-api.ts";
import { ensureSeeded } from "../seed/seed.ts";
import { haloTrialEnv, STACK_NETWORK } from "../stack.ts";
import { baseUrl, basicAuth, loadTarget } from "../target.ts";
import { buildImages, harbor } from "./harbor.ts";
import { buildTasks } from "./tasks.ts";

/** Model credentials Harbor's agents read; forwarded when set. */
const AGENT_ENV = [
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_BASE_URL",
  "CLAUDE_CODE_OAUTH_TOKEN",
  "CLAUDE_FORCE_OAUTH",
  "OPENAI_API_KEY",
  "OPENAI_BASE_URL",
  "CODEX_API_KEY",
];

function timestamp(): string {
  return new Date().toISOString().replace(/[-:]/g, "").replace(/\..*$/, "Z");
}

/**
 * The experiment comparison of a job's dataset runs, one per agent and model,
 * named "<job> (agent, model)" by the Langfuse plugin. The plugin sends them
 * as the job ends, so this waits briefly for them to appear.
 */
async function jobExperimentUrl(
  host: string,
  api: PublicApi,
  projectId: string,
  jobName: string,
  from: Date,
): Promise<string | undefined> {
  for (let attempt = 0; attempt < 10; attempt++) {
    const runs = (await api.experiments(from))
      .filter((e) => e.name.startsWith(`${jobName} (`))
      .sort((a, b) => a.name.localeCompare(b.name));
    if (runs.length > 0) {
      const params = new URLSearchParams([
        ["baseline", runs[0]!.id] as [string, string],
        ...runs.slice(1).map((r): [string, string] => ["c", r.id]),
      ]);
      return `${host.replace(/\/+$/, "")}/project/${encodeURIComponent(projectId)}/experiments/results?${params}`;
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  return undefined;
}

/**
 * The telemetry project's Traces table filtered to one job: its traces carry
 * the job name as user id (see harbor/plugin/).
 */
function jobTracesUrl(
  host: string,
  projectId: string,
  jobName: string,
  range: { from: number; to: number },
): string {
  const filter = `userId;stringOptions;;any of;${encodeURIComponent(jobName)}`;
  return (
    `${host.replace(/\/+$/, "")}/project/${encodeURIComponent(projectId)}/traces` +
    `?filter=${encodeURIComponent(filter)}&dateRange=${range.from}-${range.to}`
  );
}

/**
 * The job configs in harbor/jobs/, each with the first line of its header
 * comment as description and the models its agents run.
 */
export function listJobs(): {
  name: string;
  description: string;
  models: string[];
}[] {
  const dir = join(paths.harbor, "jobs");
  return readdirSync(dir)
    .filter((file) => /\.ya?ml$/.test(file))
    .sort()
    .map((file) => {
      const text = readFileSync(join(dir, file), "utf8");
      return {
        name: file.replace(/\.ya?ml$/, ""),
        description: /^#\s*(.*)/.exec(text)?.[1] ?? "",
        models: [...text.matchAll(/^\s*model_name:\s*(\S+)/gm)].map(
          (m) => m[1]!,
        ),
      };
    });
}

/** A job config by path, or by name in harbor/jobs/ (`codex` or `codex.yaml`). */
function jobConfigPath(job: string): string {
  if (existsSync(job)) {
    // Harbor runs in a container that mounts only this package.
    const path = resolve(job);
    const rel = relative(PACKAGE_ROOT, path);
    if (rel.startsWith("..") || isAbsolute(rel)) {
      throw new Error(
        `Job config ${path} is outside ${PACKAGE_ROOT}; move it into the package, e.g. harbor/jobs/.`,
      );
    }
    return path;
  }
  const file = join(
    paths.harbor,
    "jobs",
    /\.ya?ml$/.test(job) ? job : `${job}.yaml`,
  );
  if (!existsSync(file)) throw new Error(`No job config ${job} or ${file}`);
  return file;
}

/**
 * Run the experiment's questions with each job config in Harbor, against the
 * tier's seeded project (seeded first if needed). Every trial reads that
 * project's MCP endpoint with that project's keys. The Langfuse
 * plugin sends each job to the telemetry project as a dataset run.
 * Returns the Harbor job directories.
 */
export async function bench(opts: {
  target: string;
  experiment: string;
  tier: Tier;
  /** Job configs (agents, models, CLI versions), each run as one Harbor job. */
  jobs: string[];
  questions: string[];
  samples?: number;
  concurrency?: number;
  telemetry: boolean;
  dryRun: boolean;
  /** Extra `harbor run` arguments, passed through unchanged. */
  harborArgs: string[];
  log: (msg: string) => void;
}): Promise<string[]> {
  const { log } = opts;
  const target = loadTarget(opts.target);
  if (opts.telemetry && !target.telemetryKeys) {
    throw new Error(
      `Target ${target.name} has no MCP_BENCH_TELEMETRY_* keys; add them or pass --no-telemetry.`,
    );
  }
  const jobConfigs = opts.jobs.map(jobConfigPath);
  const experiment = await loadExperiment(opts.experiment);
  if (!experiment.tiers.includes(opts.tier)) {
    throw new Error(`Experiment ${experiment.id} has no tier "${opts.tier}"`);
  }
  const { project, data, payload } = await ensureSeeded({
    target,
    experiment,
    tier: opts.tier,
    log,
  });
  const stamp = timestamp();
  const tasksDir = buildTasks({
    experiment,
    data,
    tier: opts.tier,
    window: {
      from: new Date(payload.window.fromMs).toISOString(),
      to: new Date(payload.window.toMs).toISOString(),
    },
    questions: opts.questions,
    mcpUrl: `${(target.internalHost ?? target.host).replace(/\/$/, "")}/api/public/mcp`,
    stackNetwork: target.internalHost ? STACK_NETWORK : undefined,
    runId: stamp,
    log,
  });
  await buildImages(log);

  const tools = await listMcpTools(baseUrl(target), project.keys);
  const toolsTag = `mcp-tools-${toolsHash(tools)}`;
  log(
    `Project ${project.name}; MCP server: ${tools.length} tools (${toolsTag})`,
  );
  const jobDirs: string[] = [];
  const telemetryApi =
    opts.telemetry && !opts.dryRun
      ? new PublicApi(baseUrl(target), target.telemetryKeys!)
      : undefined;
  const telemetryProject = await telemetryApi?.project();
  const token = basicAuth(project.keys).slice("Basic ".length);
  const env: Record<string, string> = {
    LANGFUSE_MCP_TOKEN: token,
    // The Halo agent (HaloAgent) and the Langfuse plugin with a user per run
    // and a session per question (McpBenchLangfusePlugin).
    PYTHONPATH: ["agents", "plugin"]
      .map((dir) => join(paths.harbor, dir))
      .join(":"),
    // Halo signs in to the stack, which only the local stack allows.
    ...(target.name === "local" ? haloTrialEnv(project.id) : {}),
  };
  if (opts.telemetry) {
    Object.assign(env, {
      LANGFUSE_PUBLIC_KEY: target.telemetryKeys!.publicKey,
      LANGFUSE_SECRET_KEY: target.telemetryKeys!.secretKey,
      // Harbor runs on the stack network, where localhost is not Langfuse.
      LANGFUSE_BASE_URL: target.internalHost ?? target.host,
    });
  }
  for (const name of AGENT_ENV) {
    const value = process.env[name];
    if (value) env[name] = value;
  }
  // Harbor's Claude Code agent prefers ANTHROPIC_API_KEY when both are set;
  // the token wins here, as it does for Claude Code itself and for Halo (stack.ts).
  if (env.ANTHROPIC_AUTH_TOKEN) delete env.ANTHROPIC_API_KEY;

  for (const jobConfig of jobConfigs) {
    const jobName = `${experiment.id}-${opts.tier}-${basename(jobConfig).replace(/\.ya?ml$/, "")}-${stamp}`;
    const args = [
      "run",
      "--config",
      jobConfig,
      "--path",
      tasksDir,
      "--env",
      "docker",
      "--jobs-dir",
      paths.jobs,
      "--job-name",
      jobName,
      "--yes",
      ...(opts.samples ? ["--n-samples", String(opts.samples)] : []),
      ...(opts.concurrency ? ["--n-concurrent", String(opts.concurrency)] : []),
      ...(opts.telemetry
        ? [
            "--plugin",
            "mcp_bench_langfuse:McpBenchLangfusePlugin",
            "--pk",
            `tags=mcp-bench,${experiment.id},${opts.tier},${toolsTag}`,
          ]
        : []),
      ...(opts.dryRun ? ["--dry-run"] : []),
      ...opts.harborArgs,
    ];
    log(`harbor ${args.join(" ")}`);
    const started = Date.now();
    const code = await harbor({
      args,
      env,
      network: target.internalHost ? STACK_NETWORK : undefined,
    });
    if (code !== 0) throw new Error(`harbor run exited with ${code}`);
    if (opts.dryRun) continue;
    const jobDir = join(paths.jobs, jobName);
    jobDirs.push(jobDir);
    if (existsSync(jobDir)) log(`\n${reportJob(jobDir)}`);
    if (telemetryProject) {
      // Trace timestamps come from the trials; a margin covers clock skew.
      const range = {
        from: started - 5 * 60_000,
        to: Date.now() + 5 * 60_000,
      };
      const experimentUrl = await jobExperimentUrl(
        target.host,
        telemetryApi!,
        telemetryProject.id,
        jobName,
        new Date(range.from),
      );
      log(
        `\nTraces: ${jobTracesUrl(target.host, telemetryProject.id, jobName, range)}` +
          (experimentUrl
            ? `\nExperiment: ${experimentUrl}`
            : `\nExperiment: not found yet; look for "${jobName} (<agent>, <model>)" under Experiments in ${telemetryProject.name}`),
      );
    }
  }
  return jobDirs;
}
