/**
 * Runs one Halo turn without a browser, through the same HTTP calls the UI
 * makes: sign in, start a run, wait for the worker, print the answer.
 *
 * Has no dependencies and runs with plain Node 24, so Harbor can copy it into
 * a trial container (HaloAgent). It signs in with email
 * and password, so the stack needs password sign-in and no Turnstile: the
 * local bench stack, a dev stack or a preview.
 *
 *   pnpm --filter @repo/mcp-bench run halo -- "Which model costs the most?" [--approve] [--json]
 *   node runHalo.ts --prompt-file prompt.md --out /logs/agent
 *
 * Reads from the environment:
 *   HALO_HOST          e.g. http://localhost:3100
 *   HALO_EMAIL         a user who is a member of the project
 *   HALO_PASSWORD
 *   HALO_PROJECT_ID
 *   HALO_TRACES_PUBLIC_KEY, HALO_TRACES_SECRET_KEY   (optional: keys of the
 *     project the stack writes Halo's traces to, for tokens and cost)
 *
 * `--out <dir>` writes the conversation as an ATIF trajectory.json, which the
 * verifier and the Harbor viewer read. Tool approvals are rejected unless
 * `--approve` is passed, which approves each request once.
 */
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";

const POLL_INTERVAL_MS = 1_500;
/** How long a run may take before it is cancelled. */
const TIMEOUT_MS = 8 * 60_000;
/**
 * Below the task's 600s agent timeout, so the trajectory is written before
 * Harbor stops the container. The time past TIMEOUT_MS is for the usage wait.
 */
const DEADLINE_MS = 9.5 * 60_000;
const TERMINAL_STATUSES = new Set(["SUCCEEDED", "FAILED", "CANCELLED"]);

/** The parts of the AG-UI messages in a conversation snapshot used here. */
type HaloMessage = {
  role: string;
  content?: unknown;
  toolCallId?: string;
  toolCalls?: { id: string; function: { name: string; arguments: string } }[];
};

type ConversationSnapshot = {
  messages: HaloMessage[];
  latestRun: { id: string; status: string; errorCode: string | null } | null;
  pendingToolApprovals: {
    runId: string;
    approvalRequest: { toolCallId: string; toolName: string };
  }[];
};

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing ${name}`);
  }
  return value;
}

/** A signed-in Langfuse session, with a minimal cookie jar. */
export class LangfuseSession {
  private cookies = new Map<string, string>();
  readonly host: string;

  constructor(host: string) {
    this.host = host.replace(/\/$/, "");
  }

  async request(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set(
      "cookie",
      [...this.cookies].map(([name, value]) => `${name}=${value}`).join("; "),
    );
    const response = await fetch(`${this.host}${path}`, {
      ...init,
      headers,
      redirect: "manual",
    });
    for (const cookie of response.headers.getSetCookie()) {
      const [pair] = cookie.split(";");
      const separator = pair.indexOf("=");
      this.cookies.set(pair.slice(0, separator), pair.slice(separator + 1));
    }
    return response;
  }

  async signIn(email: string, password: string): Promise<void> {
    const csrf = await this.request("/api/auth/csrf");
    const { csrfToken } = (await csrf.json()) as { csrfToken: string };

    const response = await this.request("/api/auth/callback/credentials", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ email, password, csrfToken, json: "true" }),
    });
    const { url } = (await response.json()) as { url?: string };
    const error = url ? new URL(url).searchParams.get("error") : null;
    if (error || !this.hasSessionCookie()) {
      throw new Error(`Sign-in failed: ${error ?? response.status}`);
    }
  }

  private hasSessionCookie(): boolean {
    return [...this.cookies.keys()].some((name) =>
      name.includes("next-auth.session-token"),
    );
  }

  /** Calls a tRPC procedure, e.g. `inAppAgent.startRun` (superjson wire format). */
  async trpc<T>(
    procedure: string,
    input: Record<string, unknown>,
    kind: "query" | "mutation",
  ): Promise<T> {
    const path = `/api/trpc/${procedure}`;
    const payload = JSON.stringify({ json: input });
    const response =
      kind === "query"
        ? await this.request(`${path}?input=${encodeURIComponent(payload)}`)
        : await this.request(path, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: payload,
          });

    const body = (await response.json()) as {
      result?: { data: { json: T } };
      error?: { json: { message: string } };
    };
    if (!body.result) {
      throw new Error(
        `${procedure} failed: ${body.error?.json.message ?? response.status}`,
      );
    }
    return body.result.data.json;
  }
}

const textOf = (content: unknown) =>
  typeof content === "string" ? content.trim() : "";

function parseArguments(raw: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(raw);
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : { value };
  } catch {
    return { raw };
  }
}

/**
 * The conversation as an ATIF trajectory: one step per user and assistant
 * message, with each tool result attached to the step that called the tool.
 */
function toTrajectory(
  messages: HaloMessage[],
  meta: { version: string; usage?: Usage; extra: Record<string, unknown> },
) {
  const steps: Record<string, any>[] = [];
  const stepByToolCall = new Map<string, Record<string, any>>();
  for (const message of messages) {
    if (message.role === "user") {
      steps.push({
        step_id: steps.length + 1,
        source: "user",
        message: textOf(message.content),
      });
    } else if (message.role === "assistant") {
      const step: Record<string, any> = {
        step_id: steps.length + 1,
        source: "agent",
        message: textOf(message.content),
      };
      const calls = message.toolCalls ?? [];
      if (calls.length > 0) {
        step.tool_calls = calls.map((call) => ({
          tool_call_id: call.id,
          function_name: call.function.name,
          arguments: parseArguments(call.function.arguments),
        }));
        step.observation = { results: [] };
        for (const call of calls) {
          stepByToolCall.set(call.id, step);
        }
      }
      steps.push(step);
    } else if (message.role === "tool" && message.toolCallId) {
      stepByToolCall.get(message.toolCallId)?.observation.results.push({
        source_call_id: message.toolCallId,
        content:
          typeof message.content === "string"
            ? message.content
            : JSON.stringify(message.content),
      });
    }
  }
  return {
    schema_version: "ATIF-v1.8",
    session_id: meta.extra.conversationId,
    agent: { name: "halo", version: meta.version },
    steps,
    final_metrics: { total_steps: steps.length, ...meta.usage },
    extra: meta.extra,
  };
}

type Usage = {
  total_prompt_tokens: number;
  total_completion_tokens: number;
  total_cached_tokens: number;
  total_cost_usd: number | null;
};

type Generation = {
  usageDetails?: Record<string, number>;
  totalCost?: number | null;
};

/**
 * The generations of a trace, through the v2 observations API (v4 stacks
 * serve no trace-by-id endpoint). Undefined when the request fails.
 */
async function fetchGenerations(
  host: string,
  traceId: string,
  keys: { publicKey: string; secretKey: string },
): Promise<Generation[] | undefined> {
  const authorization = `Basic ${Buffer.from(`${keys.publicKey}:${keys.secretKey}`).toString("base64")}`;
  const generations: Generation[] = [];
  let cursor: string | undefined;
  do {
    const params = new URLSearchParams({
      traceId,
      type: "GENERATION",
      fields: "core,usage",
      limit: "100",
      ...(cursor ? { cursor } : {}),
    });
    const response = await fetch(
      `${host}/api/public/v2/observations?${params}`,
      {
        headers: { authorization },
      },
    );
    if (!response.ok) {
      return undefined;
    }
    const page = (await response.json()) as {
      data: Generation[];
      meta?: { cursor?: string };
    };
    generations.push(...page.data);
    cursor = page.meta?.cursor;
  } while (cursor);
  return generations;
}

/**
 * Tokens and cost of a run, from the trace Halo writes of it when the stack
 * sets LANGFUSE_AI_FEATURES_PROJECT_ID. Ingestion is asynchronous, so this
 * waits until the trace's generations stop changing. At the deadline it keeps
 * the last read; undefined when the trace never showed up.
 */
async function fetchUsage(
  host: string,
  traceId: string,
  keys: { publicKey: string; secretKey: string },
  deadline: number,
): Promise<Usage | undefined> {
  let previous: string | undefined;
  let latest: Usage | undefined;
  for (let attempt = 0; attempt < 30 && Date.now() < deadline; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    const generations = await fetchGenerations(host, traceId, keys);
    if (!generations) {
      continue;
    }
    const sum = (key: string) =>
      generations.reduce((total, o) => total + (o.usageDetails?.[key] ?? 0), 0);
    const cached = sum("cache_read_input_tokens");
    const costs = generations
      .map((o) => o.totalCost)
      .filter((cost): cost is number => typeof cost === "number");
    const usage: Usage = {
      total_prompt_tokens:
        sum("input") + cached + sum("cache_creation_input_tokens"),
      total_completion_tokens: sum("output"),
      total_cached_tokens: cached,
      // Unpriced models report no cost: null, not a free run.
      total_cost_usd:
        costs.length > 0
          ? costs.reduce((total, cost) => total + cost, 0)
          : null,
    };
    const fingerprint = JSON.stringify([generations.length, usage]);
    if (generations.length > 0) {
      if (fingerprint === previous) {
        return usage;
      }
      latest = usage;
    }
    previous = fingerprint;
  }
  return latest;
}

async function langfuseVersion(session: LangfuseSession): Promise<string> {
  const response = await session.request("/api/public/health");
  const { version } = (await response.json()) as { version?: string };
  return version ?? "unknown";
}

async function main() {
  const args = process.argv.slice(2);
  const { values, positionals } = parseArgs({
    // `pnpm run halo -- …` passes its `--` through.
    args: args[0] === "--" ? args.slice(1) : args,
    allowPositionals: true,
    options: {
      approve: { type: "boolean", default: false },
      json: { type: "boolean", default: false },
      "prompt-file": { type: "string" },
      out: { type: "string" },
    },
  });
  const message = values["prompt-file"]
    ? readFileSync(values["prompt-file"], "utf8").trim()
    : positionals.join(" ");
  if (!message) {
    throw new Error(
      'Usage: runHalo.ts "<message>" | --prompt-file <file> [--out <dir>] [--approve] [--json]',
    );
  }
  const { approve, json: asJson } = values;

  const projectId = requireEnv("HALO_PROJECT_ID");
  const session = new LangfuseSession(requireEnv("HALO_HOST"));
  await session.signIn(requireEnv("HALO_EMAIL"), requireEnv("HALO_PASSWORD"));

  const conversationId = `aconv_${randomUUID().replaceAll("-", "")}`;
  const startedAt = Date.now();
  const { runId: rootRunId } = await session.trpc<{ runId: string }>(
    "inAppAgent.startRun",
    { projectId, conversationId, message, context: [] },
    "mutation",
  );

  const decided = new Set<string>();
  let snapshot: ConversationSnapshot;
  while (true) {
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
    snapshot = await session.trpc<ConversationSnapshot>(
      "inAppAgent.getConversation",
      { projectId, conversationId },
      "query",
    );

    const pending = snapshot.pendingToolApprovals.filter(
      ({ approvalRequest }) => !decided.has(approvalRequest.toolCallId),
    );
    for (const { runId, approvalRequest } of pending) {
      console.error(
        `${approve ? "Approving" : "Rejecting"} ${approvalRequest.toolName}`,
      );
      await session.trpc(
        "inAppAgent.decideToolApproval",
        {
          projectId,
          conversationId,
          runId,
          toolCallId: approvalRequest.toolCallId,
          approved: approve,
        },
        "mutation",
      );
      decided.add(approvalRequest.toolCallId);
    }
    if (pending.length > 0) {
      continue;
    }

    const run = snapshot.latestRun;
    if (run && TERMINAL_STATUSES.has(run.status)) {
      break;
    }

    if (Date.now() - startedAt > TIMEOUT_MS) {
      if (run) {
        await session.trpc(
          "inAppAgent.cancelRun",
          { projectId, conversationId, runId: run.id },
          "mutation",
        );
      }
      throw new Error(`Timed out after ${TIMEOUT_MS / 1000}s`);
    }
  }

  const assistant = snapshot.messages.filter((m) => m.role === "assistant");
  const toolCalls = assistant.flatMap((m) =>
    (m.toolCalls ?? []).map((call) => call.function.name),
  );
  const result = {
    conversationId,
    runId: snapshot.latestRun?.id,
    status: snapshot.latestRun?.status,
    errorCode: snapshot.latestRun?.errorCode ?? null,
    durationMs: Date.now() - startedAt,
    toolCalls,
    answer:
      assistant
        .map((m) => textOf(m.content))
        .filter(Boolean)
        .at(-1) ?? "",
  };

  if (values.out) {
    mkdirSync(values.out, { recursive: true });
    // Continuation runs after approvals share the root run's trace.
    const traceId = `${rootRunId}-trace`;
    const tracesKeys = {
      publicKey: process.env.HALO_TRACES_PUBLIC_KEY,
      secretKey: process.env.HALO_TRACES_SECRET_KEY,
    };
    const usage =
      tracesKeys.publicKey && tracesKeys.secretKey
        ? await fetchUsage(
            session.host,
            traceId,
            {
              publicKey: tracesKeys.publicKey,
              secretKey: tracesKeys.secretKey,
            },
            startedAt + DEADLINE_MS,
          )
        : undefined;
    if (!usage) {
      console.error(`No usage found for trace ${traceId}`);
    }
    const trajectory = toTrajectory(snapshot.messages, {
      version: await langfuseVersion(session),
      usage,
      extra: {
        traceId,
        conversationId,
        runId: result.runId,
        status: result.status,
        errorCode: result.errorCode,
        durationMs: result.durationMs,
      },
    });
    writeFileSync(
      join(values.out, "trajectory.json"),
      JSON.stringify(trajectory, null, 2),
    );
  }

  if (asJson) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(
      `${result.status} in ${(result.durationMs / 1000).toFixed(1)}s, ` +
        `${toolCalls.length} tool calls (conversation ${conversationId})`,
    );
    if (result.errorCode) {
      console.log(`error: ${result.errorCode}`);
    }
    if (toolCalls.length > 0) {
      console.log(`tools: ${toolCalls.join(" → ")}`);
    }
    console.log(`\n${result.answer}`);
  }

  if (result.status !== "SUCCEEDED") {
    process.exitCode = 1;
  }
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
