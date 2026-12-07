import { parseArgs, type ParseArgsConfig } from "node:util";
import { z } from "zod";

const TIERS = ["tiny", "small", "medium", "full"] as const;
export const Tier = z.enum(TIERS);
export type Tier = z.infer<typeof Tier>;

export const AGENTS = ["claude-code", "codex"] as const;
export const AgentId = z.enum(AGENTS);
export type AgentId = z.infer<typeof AgentId>;

type Options = NonNullable<ParseArgsConfig["options"]>;

/** Flags shared by every command that talks to a target. */
export const commonOptions = {
  target: { type: "string", default: "local" },
  experiment: { type: "string", default: "tau2-support" },
  tier: { type: "string", default: "tiny" },
  help: { type: "boolean", short: "h", default: false },
} satisfies Options;

export function parseFlags<O extends Options>(argv: string[], options: O) {
  return parseArgs({
    args: argv,
    options,
    allowPositionals: true,
    strict: true,
  });
}

const RunFlags = z.object({
  target: z.string(),
  experiment: z.string(),
  tier: Tier,
  agent: AgentId,
  model: z.string().optional(),
  repeats: z.coerce.number().int().min(1).max(50),
  timeoutS: z.coerce.number().int().min(10),
  maxTurns: z.coerce.number().int().min(1),
  concurrency: z.coerce.number().int().min(1).max(16),
  runner: z.enum(["docker", "host"]).optional(),
  question: z.array(z.string()).default([]),
  resume: z.string().optional(),
  telemetry: z.boolean(),
  skipVerify: z.boolean(),
  langfuseCommit: z.string().optional(),
});
export type RunFlags = z.infer<typeof RunFlags>;

const runOptions = {
  ...commonOptions,
  agent: { type: "string", default: "claude-code" },
  model: { type: "string" },
  repeats: { type: "string", default: "3" },
  "timeout-s": { type: "string", default: "600" },
  "max-turns": { type: "string", default: "40" },
  concurrency: { type: "string", default: "1" },
  runner: { type: "string" },
  question: { type: "string", multiple: true },
  resume: { type: "string" },
  "no-telemetry": { type: "boolean", default: false },
  "skip-verify": { type: "boolean", default: false },
  "langfuse-commit": { type: "string" },
} satisfies Options;

export function parseRunFlags(argv: string[]): RunFlags {
  const { values } = parseFlags(argv, runOptions);
  const parsed = RunFlags.safeParse({
    target: values.target,
    experiment: values.experiment,
    tier: values.tier,
    agent: values.agent,
    model: values.model,
    repeats: values.repeats,
    timeoutS: values["timeout-s"],
    maxTurns: values["max-turns"],
    concurrency: values.concurrency,
    runner: values.runner,
    question: values.question ?? [],
    resume: values.resume,
    telemetry: !values["no-telemetry"],
    skipVerify: values["skip-verify"],
    langfuseCommit: values["langfuse-commit"],
  });
  if (!parsed.success) {
    throw new Error(`Invalid run flags: ${z.prettifyError(parsed.error)}`);
  }
  return parsed.data;
}

/** Re-serialize run flags, e.g. to re-execute the run inside the bench container. */
export function runFlagsToArgv(flags: RunFlags): string[] {
  const argv = [
    "--target",
    flags.target,
    "--experiment",
    flags.experiment,
    "--tier",
    flags.tier,
    "--agent",
    flags.agent,
    "--repeats",
    String(flags.repeats),
    "--timeout-s",
    String(flags.timeoutS),
    "--max-turns",
    String(flags.maxTurns),
    "--concurrency",
    String(flags.concurrency),
  ];
  if (flags.model) argv.push("--model", flags.model);
  for (const q of flags.question) argv.push("--question", q);
  if (flags.resume) argv.push("--resume", flags.resume);
  if (!flags.telemetry) argv.push("--no-telemetry");
  if (flags.skipVerify) argv.push("--skip-verify");
  if (flags.langfuseCommit)
    argv.push("--langfuse-commit", flags.langfuseCommit);
  return argv;
}
