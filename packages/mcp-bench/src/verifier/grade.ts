import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { ExpectedAnswer } from "../bench/tasks.ts";
import { loadExperiment } from "../experiment/registry.ts";
import { parseAnswer } from "./answer.ts";

const MAX_LOG_BYTES = 20_000_000;

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const files: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      if (name !== "sessions") files.push(...walk(full));
    } else if (stat.size <= MAX_LOG_BYTES) {
      files.push(full);
    }
  }
  return files;
}

/** Last assistant text in Claude Code stream-json or Codex `exec --json` output. */
function finalTextFromStream(text: string): string | undefined {
  let answer: string | undefined;
  for (const line of text.split("\n")) {
    let event: any;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    if (!event || typeof event !== "object") continue;
    if (event.type === "result" && typeof event.result === "string") {
      answer = event.result; // Claude Code
    }
    const item = event.item;
    if (
      event.type === "item.completed" &&
      item?.type === "agent_message" &&
      typeof item.text === "string"
    ) {
      answer = item.text; // Codex
    }
  }
  return answer;
}

/** Text of an ATIF message: a string, or the text parts of a part list. */
function messageText(message: unknown): string {
  if (typeof message === "string") return message;
  if (!Array.isArray(message)) return "";
  return message
    .filter((p: any) => p?.type === "text")
    .map((p: any) => p.text)
    .join("\n");
}

/** Last agent message in a Harbor ATIF trajectory. */
function finalTextFromTrajectory(trajectory: any): string | undefined {
  const steps: any[] = Array.isArray(trajectory?.steps) ? trajectory.steps : [];
  for (const step of [...steps].reverse()) {
    if (step?.source !== "agent") continue;
    const text = messageText(step.message);
    if (text.trim()) return text;
  }
  return undefined;
}

/**
 * MCP tool calls per tool in the agent's ATIF trajectory. The job configs
 * leave Claude Code and Codex only the langfuse MCP tools, so all their calls
 * count. Halo also has tools of its own; its MCP tools are `langfuse_<tool>`,
 * except its built-in `langfuse_askUserQuestions`.
 */
function toolCalls(agentLogs: string): Record<string, number> {
  const file = walk(agentLogs).find((f) => f.endsWith("trajectory.json"));
  const counts: Record<string, number> = {};
  if (!file) return counts;
  let trajectory: any;
  try {
    trajectory = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return counts;
  }
  const steps: any[] = Array.isArray(trajectory?.steps) ? trajectory.steps : [];
  const isMcpCall =
    trajectory?.agent?.name === "halo"
      ? (name: string) =>
          name.startsWith("langfuse_") && name !== "langfuse_askUserQuestions"
      : () => true;
  for (const step of steps) {
    for (const call of Array.isArray(step?.tool_calls) ? step.tool_calls : []) {
      const name = String(call?.function_name ?? "unknown");
      if (isMcpCall(name)) counts[name] = (counts[name] ?? 0) + 1;
    }
  }
  return counts;
}

/** The agent's final reply: the CLI's own output first, the trajectory as fallback. */
function finalAnswer(agentLogs: string): string | undefined {
  const files = walk(agentLogs);
  let answer: string | undefined;
  for (const file of files) {
    if (!/\.(txt|jsonl|log)$/.test(file)) continue;
    answer = finalTextFromStream(readFileSync(file, "utf8")) ?? answer;
  }
  if (answer) return answer;
  const trajectory = files.find((f) => f.endsWith("trajectory.json"));
  if (!trajectory) return undefined;
  try {
    return finalTextFromTrajectory(
      JSON.parse(readFileSync(trajectory, "utf8")),
    );
  } catch {
    return undefined;
  }
}

export interface VerifyOptions {
  expected: string;
  agentLogs: string;
  out: string;
}

/**
 * Grade one trial: parse the final JSON block with the question's schema,
 * compare it with the answer key using the question's grader, and write
 * Harbor's reward.json (numbers only) plus details.json.
 */
export async function verify(opts: VerifyOptions): Promise<void> {
  const expected = JSON.parse(
    readFileSync(opts.expected, "utf8"),
  ) as ExpectedAnswer;
  const experiment = await loadExperiment(expected.experiment);
  const question = experiment.questions.find((q) => q.id === expected.question);
  if (!question) {
    throw new Error(
      `Experiment ${expected.experiment} has no question ${expected.question}`,
    );
  }
  const tools = toolCalls(opts.agentLogs);

  const text = finalAnswer(opts.agentLogs);
  const parsed = text
    ? parseAnswer(text, question.answerSchema)
    : ({
        ok: false,
        reason: "no final reply found in the agent logs",
      } as const);
  const grade = parsed.ok
    ? question.grade(expected.expected, parsed.value)
    : { correct: false, detail: parsed.reason };

  const reward = {
    correct: grade.correct ? 1 : 0,
    answer_parsed: parsed.ok ? 1 : 0,
    mcp_calls: Object.values(tools).reduce((a, b) => a + b, 0),
  };
  mkdirSync(opts.out, { recursive: true });
  writeFileSync(join(opts.out, "reward.json"), JSON.stringify(reward));
  writeFileSync(
    join(opts.out, "details.json"),
    JSON.stringify(
      {
        question: expected.question,
        detail: grade.detail,
        expected: expected.expected,
        actual: parsed.ok ? parsed.value : undefined,
        final_text: text?.slice(-4000),
        tools,
      },
      null,
      2,
    ),
  );
  console.log(JSON.stringify(reward));
}
