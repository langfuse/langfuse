import { randomBytes } from "node:crypto";
import { constants, open, readFile } from "node:fs/promises";

// Claude Code interleaves JSON records with harness diagnostics. Read only the
// tail of the redacted log and never follow a link supplied by the sandbox.
async function readLogTail() {
  const file = await open(
    "/tmp/gh-aw/agent-stdio.log",
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.nlink !== 1) throw new Error("Invalid log");
    const tail = Buffer.alloc(Math.min(stat.size, 1024 * 1024));
    const { bytesRead } = await file.read(
      tail,
      0,
      tail.length,
      stat.size - tail.length,
    );
    return tail.toString("utf8", 0, bytesRead);
  } finally {
    await file.close();
  }
}

export function buildIOSpan(input, log, env) {
  const traceId = env.GITHUB_AW_OTEL_TRACE_ID;
  const parentSpanId = env.GITHUB_AW_OTEL_PARENT_SPAN_ID;
  if (!/^[\da-f]{32}$/.test(traceId) || !/^[\da-f]{16}$/.test(parentSpanId))
    throw new Error("Missing trace context");

  for (const line of log.split("\n").reverse()) {
    if (!line.startsWith("{")) continue;
    let record;
    try {
      record = JSON.parse(line);
    } catch {
      continue;
    }
    if (record.type !== "result") continue;
    if (
      record.subtype !== "success" ||
      record.is_error ||
      typeof record.result !== "string" ||
      !record.result.trim()
    ) {
      break;
    }

    // gh-aw already reports the model, duration and usage. Record the I/O
    // as a point in time so neither generation cost nor latency is duplicated.
    const now = String(Date.now()) + "000000";
    const thinkingTokens = record.usage?.output_tokens_details?.thinking_tokens;
    const attributes = {
      ...JSON.parse(env.GH_AW_OTLP_ATTRIBUTES),
      "langfuse.observation.type": "span",
      "langfuse.observation.input": JSON.stringify(input),
      "langfuse.observation.output": record.result.slice(0, 64 * 1024),
    };
    if (Number.isSafeInteger(thinkingTokens) && thinkingTokens >= 0) {
      attributes["langfuse.observation.metadata.thinking_tokens"] =
        String(thinkingTokens);
    }
    return {
      traceId,
      parentSpanId,
      spanId: randomBytes(8).toString("hex"),
      name: "gh-aw.agent.io",
      kind: 1,
      startTimeUnixNano: now,
      endTimeUnixNano: now,
      attributes: Object.entries(attributes).map(([key, stringValue]) => ({
        key,
        value: { stringValue },
      })),
    };
  }
  throw new Error("Missing final reply");
}

async function sendIO() {
  const authorization = process.env.OTEL_EXPORTER_OTLP_HEADERS?.match(
    /(?:^|,)Authorization=(Basic [A-Za-z0-9+/]+=*)(?:,|$)/,
  )?.[1];
  if (!authorization) throw new Error("Missing authorization");
  const input = JSON.parse(
    await readFile(new URL("./trace-input.json", import.meta.url), "utf8"),
  );
  const span = buildIOSpan(input, await readLogTail(), process.env);
  const response = await fetch(
    "https://cloud.langfuse.com/api/public/otel/v1/traces",
    {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
      headers: {
        authorization,
        "content-type": "application/json",
        "x-langfuse-ingestion-version": "4",
      },
      body: JSON.stringify({
        resourceSpans: [
          {
            scopeSpans: [
              {
                scope: { name: "dependabot-security-maintainer" },
                spans: [span],
              },
            ],
          },
        ],
      }),
    },
  );
  if (!response.ok) throw new Error("Export failed");
}

if (import.meta.main) {
  // Parse errors may include fragments of the transcript.
  sendIO().catch(() => {
    console.warn(
      "::warning::Could not export the security maintainer's I/O to Langfuse.",
    );
  });
}
