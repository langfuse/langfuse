import {
  chmodSync,
  cpSync,
  existsSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { Experiment, Question, Tier } from "../experiment/types.ts";
import { paths } from "../paths.ts";
import { buildPrompt } from "./prompt.ts";

/** What the verifier grades against; written to each task's tests/. */
export interface ExpectedAnswer {
  experiment: string;
  experimentVersion: number;
  question: string;
  tier: Tier;
  expected: unknown;
}

const TEMPLATE = join(paths.harbor, "task");
const STACK_NETWORK_COMPOSE = join(paths.harbor, "stack-network.compose.yaml");

const tomlString = (s: string) => JSON.stringify(s);

function fill(text: string, values: Record<string, string>): string {
  return text.replace(/\{\{([A-Z_]+)\}\}/g, (match, key: string) => {
    const value = values[key];
    if (value === undefined) throw new Error(`No value for ${match}`);
    return value;
  });
}

/** Task directories of earlier runs are removed after this long. */
const TASK_DIR_TTL_MS = 24 * 60 * 60_000;

function pruneOldTaskDirs(root: string): void {
  if (!existsSync(root)) return;
  for (const name of readdirSync(root)) {
    const path = join(root, name);
    if (Date.now() - statSync(path).mtimeMs > TASK_DIR_TTL_MS) {
      rmSync(path, { recursive: true, force: true });
    }
  }
}

/**
 * Generate one Harbor task per question from `harbor/task/`: the prompt as
 * instruction.md and the answer key in tests/expected.json. Returns the
 * directory holding the tasks.
 */
export function buildTasks<TData>(opts: {
  experiment: Experiment<TData>;
  data: TData;
  tier: Tier;
  /** Time range of the seeded data, shown in the prompt. */
  window: { from: string; to: string };
  /** MCP endpoint as the agent container reaches it. */
  mcpUrl: string;
  /** Docker network of the local stack; the agent joins it when set. */
  stackNetwork?: string;
  /** Names this run's task directory, so concurrent runs do not share one. */
  runId: string;
  /** Only these question ids (default: every question of the tier). */
  questions: string[];
  log: (msg: string) => void;
}): string {
  const { experiment, data, tier } = opts;
  const unknown = opts.questions.filter(
    (id) => !experiment.questions.some((q) => q.id === id),
  );
  if (unknown.length > 0) {
    throw new Error(`Unknown question(s): ${unknown.join(", ")}`);
  }
  const questions = experiment.questions.filter(
    (q) =>
      q.tiers.includes(tier) &&
      (opts.questions.length === 0 || opts.questions.includes(q.id)),
  );
  if (questions.length === 0) throw new Error("No questions selected.");

  const root = join(paths.build, "tasks");
  pruneOldTaskDirs(root);
  const dir = join(root, `${experiment.id}-${tier}-${opts.runId}`);
  rmSync(dir, { recursive: true, force: true });
  const taskToml = readFileSync(join(TEMPLATE, "task.toml"), "utf8");
  const stackCompose =
    opts.stackNetwork &&
    fill(readFileSync(STACK_NETWORK_COMPOSE, "utf8"), {
      STACK_NETWORK: opts.stackNetwork,
    });

  for (const question of questions as Question<TData>[]) {
    const task = join(dir, question.id);
    cpSync(TEMPLATE, task, { recursive: true });
    if (stackCompose) {
      writeFileSync(
        join(task, "environment", "docker-compose.yaml"),
        stackCompose,
      );
    }
    writeFileSync(
      join(task, "instruction.md"),
      buildPrompt(question, data, {
        experimentContext: experiment.context,
        window: opts.window,
      }) + "\n",
    );
    writeFileSync(
      join(task, "task.toml"),
      fill(taskToml, {
        TASK_NAME: tomlString(`mcp-bench/${experiment.id}-${question.id}`),
        DESCRIPTION: tomlString(
          `${experiment.id}: ${question.id} (${question.category})`,
        ),
        EXPERIMENT: tomlString(experiment.id),
        EXPERIMENT_VERSION: String(experiment.version),
        QUESTION: tomlString(question.id),
        CATEGORY: tomlString(question.category),
        TIER: tomlString(tier),
        MCP_URL: tomlString(opts.mcpUrl),
      }),
    );
    const expected: ExpectedAnswer = {
      experiment: experiment.id,
      experimentVersion: experiment.version,
      question: question.id,
      tier,
      expected: question.answer(data),
    };
    writeFileSync(
      join(task, "tests", "expected.json"),
      JSON.stringify(expected, null, 2) + "\n",
    );
    chmodSync(join(task, "tests", "test.sh"), 0o755);
  }
  opts.log(`Built ${questions.length} tasks in ${dir}`);
  return dir;
}
