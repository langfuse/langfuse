import { z } from "zod";

export const SCHEMA_VERSION = 1;

const OUTCOMES = [
  "correct",
  "incorrect",
  "unparseable",
  "timeout",
  "max_turns",
  "error",
] as const;
export const Outcome = z.enum(OUTCOMES);
export type Outcome = z.infer<typeof Outcome>;

const Usage = z.object({
  input: z.number(),
  output: z.number(),
  cacheRead: z.number(),
  cacheWrite: z.number(),
});

export const Attempt = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  runId: z.string(),
  questionId: z.string(),
  category: z.string(),
  repeat: z.number().int(),
  outcome: Outcome,
  expected: z.unknown(),
  answer: z.unknown().nullable(),
  gradeDetail: z.string().nullable(),
  parseError: z.string().nullable(),
  error: z.string().nullable(),
  model: z.string(),
  usage: Usage,
  costUsd: z.number().nullable(),
  costSource: z.enum(["cli", "pricing-table", "unknown"]),
  numTurns: z.number().int(),
  turnsSource: z.enum(["reported", "estimated"]),
  mcpCalls: z.number().int(),
  mcpCallsByTool: z.record(z.string(), z.number()),
  mcpBytes: z.number().int(),
  toolErrors: z.number().int(),
  nonMcpToolCalls: z.array(z.string()),
  wallTimeS: z.number(),
  startedAt: z.iso.datetime(),
  endedAt: z.iso.datetime(),
  exitCode: z.number().nullable(),
  traceId: z.string().nullable(),
  transcript: z.string(),
});
export type Attempt = z.infer<typeof Attempt>;

export const RunInfo = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  runId: z.string(),
  target: z.string(),
  experiment: z.object({
    id: z.string(),
    version: z.number(),
    hash: z.string(),
  }),
  tier: z.string(),
  cohortHash: z.string(),
  anchor: z.string(),
  source: z.record(z.string(), z.unknown()),
  agent: z.string(),
  cliVersion: z.string(),
  model: z.string(),
  langfuse: z.object({
    host: z.string(),
    version: z.string().nullable(),
    commit: z.string().nullable(),
    dataProjectId: z.string(),
  }),
  mcp: z.object({ toolsHash: z.string(), toolCount: z.number().int() }),
  runner: z.object({ mode: z.enum(["docker", "host"]), hostname: z.string() }),
  settings: z.object({
    repeats: z.number().int(),
    timeoutS: z.number().int(),
    maxTurns: z.number().int(),
    concurrency: z.number().int(),
  }),
  questions: z.array(z.string()),
  telemetry: z
    .object({
      datasetName: z.string(),
      runName: z.string(),
      experimentUrl: z.string().nullable(),
      /** Metadata key holding the run id on every telemetry trace and the dataset run. */
      runIdMetadataKey: z.string().optional(),
      /** Telemetry traces table filtered to this run. */
      tracesUrl: z.string().nullable().optional(),
    })
    .nullable(),
  startedAt: z.iso.datetime(),
  endedAt: z.iso.datetime().nullable(),
});
export type RunInfo = z.infer<typeof RunInfo>;

export const Summary = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  runId: z.string(),
  attempts: z.number().int(),
  outcomes: z.record(z.string(), z.number()),
  accuracy: z.number(),
  totalCostUsd: z.number().nullable(),
  costPerCorrectUsd: z.number().nullable(),
  costPerAttemptUsd: z.object({
    p50: z.number().nullable(),
    p90: z.number().nullable(),
  }),
  tokens: Usage,
  mcpCalls: z.object({
    mean: z.number(),
    byTool: z.record(z.string(), z.number()),
  }),
  mcpBytes: z.object({ mean: z.number(), total: z.number() }),
  wallTimeS: z.object({ p50: z.number(), p90: z.number() }),
  toolErrors: z.number().int(),
  nonMcpToolCalls: z.number().int(),
  byQuestion: z.array(
    z.object({
      questionId: z.string(),
      category: z.string(),
      attempts: z.number().int(),
      correct: z.number().int(),
      outcomes: z.array(Outcome),
      meanCostUsd: z.number().nullable(),
      meanMcpCalls: z.number(),
    }),
  ),
});
export type Summary = z.infer<typeof Summary>;
