import { z } from "zod";
import { readFile } from "node:fs/promises";
import {
  createIngestionEventSchema,
  parseClickhouseUTCDateTimeFormat,
  parseOutboundUrl,
  type ObservationRecordInsertType,
} from "../../../src/server";
import { DEFAULT_SEED_API_KEY } from "../utils/postgres-seed-constants";
import { agentsMvpScenario, buildAgentsMvpFixture } from "./agents-mvp";
import {
  chunk,
  SeedError,
  type ScenarioContext,
  type ScenarioDefinition,
  type SeedSummary,
} from "./types";

const VERIFY_BUDGET_MS = 12 * 60_000;
const POLL_INTERVAL_MS = 15_000;
const ingestionEvent = createIngestionEventSchema(false);
const IDENTITY_KEYS = [
  "attributes.agent.name",
  "lc_agent_name",
  "attributes.gen_ai.agent.name",
];
const BOUNDARY_KEYS = [
  "scope.name",
  "attributes.gen_ai.operation.name",
  "attributes.openinference.span.kind",
];
const OBSERVATION_EVENTS: Record<ObservationRecordInsertType["type"], string> =
  {
    AGENT: "agent-create",
    TOOL: "tool-create",
    CHAIN: "chain-create",
    GENERATION: "generation-create",
    SPAN: "span-create",
    EVENT: "event-create",
    RETRIEVER: "retriever-create",
    EVALUATOR: "evaluator-create",
    EMBEDDING: "embedding-create",
    GUARDRAIL: "guardrail-create",
  };

const ObservationPage = z.object({
  data: z.array(
    z.object({
      id: z.string(),
      projectId: z.string(),
      traceId: z.string().nullable(),
      type: z.string(),
      parentObservationId: z.string().nullable(),
      name: z.string().nullish(),
      environment: z.string().nullish(),
      userId: z.string().nullish(),
      metadata: z.record(z.string(), z.unknown()).nullish(),
      costDetails: z.record(z.string(), z.number()).optional(),
      totalCost: z.number().nullable().optional(),
    }),
  ),
  meta: z.object({ cursor: z.string().optional() }),
});
type ApiObservation = z.infer<typeof ObservationPage>["data"][number];

function previewOrigin(value: string) {
  const url = parseOutboundUrl(value);
  if (
    url.protocol !== "https:" ||
    !/^pr-[1-9]\d*\.preview\.langfuse\.com$/.test(url.hostname) ||
    url.port ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  ) {
    throw new SeedError(
      "--base-url must be a PR preview origin, e.g. https://pr-123.preview.langfuse.com",
      "this scenario writes synthetic demo data only to disposable previews",
    );
  }
  return url.origin;
}

const apiHeaders = {
  Authorization: `Basic ${Buffer.from(`${DEFAULT_SEED_API_KEY.public}:${DEFAULT_SEED_API_KEY.secret}`).toString("base64")}`,
  "Content-Type": "application/json",
};

type ApiContext = ScenarioContext & { apiHeaders: typeof apiHeaders };

async function previewHeaders(host: string, projectId: string, file: string) {
  if (!file) return apiHeaders;
  let keys: {
    host: string;
    projectId: string;
    publicKey: string;
    secretKey: string;
  };
  try {
    keys = z
      .object({
        host: z.string(),
        projectId: z.string(),
        publicKey: z.string().min(1),
        secretKey: z.string().min(1),
      })
      .parse(JSON.parse(await readFile(file, "utf8")));
  } catch {
    throw new SeedError(
      "Cannot read the synthetic preview API key file",
      "use a private JSON file with host, projectId, publicKey and secretKey",
    );
  }
  if (keys.host !== host || keys.projectId !== projectId)
    throw new SeedError(
      "The API key file must match the preview origin and project",
    );
  return {
    ...apiHeaders,
    Authorization: `Basic ${Buffer.from(`${keys.publicKey}:${keys.secretKey}`).toString("base64")}`,
  };
}

/** Public legacy ingestion has no native scope column; positive boundaries use synthetic OpenInference metadata. */
function publicObservation(
  observation: ObservationRecordInsertType,
): ObservationRecordInsertType {
  const metadata = { ...observation.metadata };
  const names = new Set(
    IDENTITY_KEYS.map((key) => metadata[key]).filter(
      (name): name is string => typeof name === "string" && name.length > 0,
    ),
  );
  if (
    metadata["attributes.gen_ai.operation.name"] !== "invoke_agent" ||
    metadata["scope.name"] !== "pydantic-ai" ||
    names.size !== 1
  )
    return observation;
  metadata["attributes.gen_ai.operation.name"] = "";
  metadata["scope.name"] = "synthetic-openinference";
  metadata["attributes.agent.name"] = [...names][0];
  metadata["attributes.openinference.span.kind"] = "AGENT";
  return { ...observation, metadata };
}

async function request(
  ctx: ApiContext,
  path: string,
  init?: RequestInit,
  deadline?: number,
) {
  while (true) {
    if (deadline !== undefined && Date.now() >= deadline)
      throw new SeedError(
        "Preview seed verification exceeded its 12-minute budget",
      );
    const signal = AbortSignal.timeout(
      Math.max(
        1,
        Math.min(15_000, (deadline ?? Date.now() + 15_000) - Date.now()),
      ),
    );
    try {
      const response = await fetch(`${previewOrigin(ctx.baseUrl)}${path}`, {
        ...init,
        headers: ctx.apiHeaders,
        redirect: "error",
        signal,
      });
      if (response.status === 429 && deadline !== undefined) {
        const retryAfter = response.headers.get("retry-after");
        const seconds = Number(retryAfter);
        const retryAt =
          retryAfter && !Number.isFinite(seconds)
            ? Date.parse(retryAfter)
            : NaN;
        const waitMs = Math.max(
          1000,
          retryAfter && Number.isFinite(seconds)
            ? seconds * 1000
            : retryAt - Date.now() || 60_000,
        );
        await response.body?.cancel();
        if (Date.now() + waitMs >= deadline)
          throw new SeedError(
            "Preview API rate limit exceeds the remaining verification budget",
            "wait for Retry-After, then rerun with --verify-only",
          );
        ctx.log(
          `public read rate limited; honoring Retry-After (${Math.ceil(waitMs / 1000)}s)`,
        );
        await new Promise((resolve) => setTimeout(resolve, waitMs));
        continue;
      }
      if (!response.ok)
        throw new SeedError(
          `Preview seed API ${init?.method ?? "GET"} ${path.split("?")[0]} returned ${response.status}`,
          "use a healthy preview and a key scoped to the synthetic target project",
        );
      return (await response.json()) as unknown;
    } catch (error) {
      const timedOut =
        (error instanceof Error && error.name === "TimeoutError") ||
        (signal.aborted && signal.reason?.name === "TimeoutError");
      if (
        deadline === undefined ||
        (init?.method ?? "GET") !== "GET" ||
        !timedOut
      )
        throw error;
      if (Date.now() >= deadline)
        throw new SeedError(
          "Preview seed verification exceeded its 12-minute budget",
        );
      ctx.log("public read timed out; retrying within the verification budget");
      await new Promise((resolve) =>
        setTimeout(resolve, Math.min(POLL_INTERVAL_MS, deadline - Date.now())),
      );
    }
  }
}

const iso = (value: string) =>
  parseClickhouseUTCDateTimeFormat(value).toISOString();
const json = (value: string | null | undefined) =>
  value ? (JSON.parse(value) as unknown) : null;

function ingestionBatch(fixture: ReturnType<typeof buildAgentsMvpFixture>) {
  return [
    ...fixture.traces.map((trace) =>
      ingestionEvent.parse({
        id: `seed-event-${trace.id}`,
        timestamp: iso(trace.event_ts),
        type: "trace-create",
        body: {
          id: trace.id,
          timestamp: iso(trace.timestamp),
          name: trace.name,
          environment: trace.environment,
          userId: trace.user_id,
          sessionId: trace.session_id,
          metadata: trace.metadata,
          tags: trace.tags,
          release: trace.release,
          version: trace.version,
          input: json(trace.input),
          output: json(trace.output),
          public: false,
        },
      }),
    ),
    ...fixture.observations.map((observation) =>
      ingestionEvent.parse({
        id: `seed-event-${observation.id}`,
        timestamp: iso(observation.event_ts),
        type: OBSERVATION_EVENTS[observation.type],
        body: {
          id: observation.id,
          traceId: observation.trace_id,
          parentObservationId: observation.parent_observation_id,
          name: observation.name,
          environment: observation.environment,
          metadata: observation.metadata,
          startTime: iso(observation.start_time),
          endTime: observation.end_time ? iso(observation.end_time) : null,
          completionStartTime: observation.completion_start_time
            ? iso(observation.completion_start_time)
            : null,
          level: observation.level,
          statusMessage: observation.status_message,
          input: json(observation.input),
          output: json(observation.output),
          model: observation.provided_model_name,
          modelParameters: json(observation.model_parameters),
          usageDetails: observation.usage_details,
          costDetails: observation.cost_details,
        },
      }),
    ),
  ];
}

async function readTrace(
  ctx: ApiContext,
  traceId: string,
  range: { from: string; to: string },
  deadline: number,
): Promise<ApiObservation[]> {
  const rows: ApiObservation[] = [];
  let cursor: string | undefined;
  const seen = new Set<string>();
  do {
    if (Date.now() >= deadline)
      throw new SeedError(
        "Preview seed verification exceeded its 12-minute budget",
      );
    const query = new URLSearchParams({
      traceId,
      fromStartTime: range.from,
      toStartTime: range.to,
      limit: "1000",
      fields: "basic,metadata,usage,model",
      expandMetadata: [...IDENTITY_KEYS, ...BOUNDARY_KEYS].join(","),
    });
    if (cursor) query.set("cursor", cursor);
    const page = ObservationPage.parse(
      await request(
        ctx,
        `/api/public/v2/observations?${query}`,
        undefined,
        deadline,
      ),
    );
    rows.push(...page.data);
    cursor = page.meta.cursor;
    if (cursor && seen.has(cursor))
      throw new SeedError("Preview observation readback repeated a cursor");
    if (cursor) seen.add(cursor);
    if (seen.size > 20 || rows.length > 10_000)
      throw new SeedError(
        "Preview observation readback exceeded the bounded trace budget",
      );
  } while (cursor);
  return rows;
}

function verifyRows(
  ctx: ScenarioContext,
  fixture: Pick<
    ReturnType<typeof buildAgentsMvpFixture>,
    "traces" | "observations"
  >,
  rows: ApiObservation[],
) {
  const byId = new Map(rows.map((row) => [row.id, row]));
  for (const trace of fixture.traces) {
    if (!byId.has(`t-${trace.id}`)) return `waiting for trace ${trace.id}`;
  }
  const traceById = new Map(fixture.traces.map((trace) => [trace.id, trace]));
  for (const expected of fixture.observations) {
    const actual = byId.get(expected.id);
    if (!actual) return `waiting for observation ${expected.id}`;
    if (
      actual.projectId !== ctx.projectId ||
      actual.traceId !== expected.trace_id ||
      actual.type !== expected.type ||
      actual.name !== expected.name ||
      actual.environment !== expected.environment ||
      actual.userId !== traceById.get(expected.trace_id ?? "")?.user_id
    )
      return `observation context mismatch for ${expected.id}`;
    if (
      actual.parentObservationId !==
      (expected.parent_observation_id ?? `t-${expected.trace_id}`)
    )
      return `parent mismatch for ${expected.id}`;
    for (const [key, value] of Object.entries(expected.metadata ?? {})) {
      if (actual.metadata?.[key] !== value)
        return `metadata mismatch for ${expected.id}: ${key}`;
    }
    const expectedCost = expected.cost_details ?? {};
    const actualCost = actual.costDetails ?? {};
    if (
      Object.keys(expectedCost).length === 0 &&
      Object.keys(actualCost).length !== 0
    )
      return `unavailable cost mismatch for ${expected.id}`;
    for (const [key, value] of Object.entries(expectedCost)) {
      if (Math.abs((actualCost[key] ?? -1) - value) > 1e-9)
        return `recorded cost mismatch for ${expected.id}: ${key}`;
    }
  }
  return null;
}

const run = async (
  input: ScenarioContext,
  params: Record<string, string | number | boolean>,
): Promise<SeedSummary> => {
  const startedAt = Date.now();
  const baseUrl = previewOrigin(String(params["base-url"] || input.baseUrl));
  const ctx: ApiContext = {
    ...input,
    baseUrl,
    apiHeaders: await previewHeaders(
      baseUrl,
      input.projectId,
      String(params["api-key-file"] || ""),
    ),
  };
  if ((params.days as number) > 6)
    throw new SeedError(
      "Public API seeding supports at most six completed UTC days",
      "legacy propagation limits trace context to a rolling seven days; use the direct agents-mvp scenario for older fixture history",
    );
  const activityPerDay = Number(params["activity-per-day"] ?? 0);
  if (
    !Number.isInteger(activityPerDay) ||
    activityPerDay < 0 ||
    activityPerDay > 100
  )
    throw new SeedError(
      "--activity-per-day must be an integer between 0 and 100 for public API seeding",
    );
  if (params.v4 === false)
    throw new SeedError("agents-mvp-api requires v4 event readback");
  const today = new Date(startedAt).toISOString().slice(0, 10);
  if (params["verify-only"] === true && !params["reference-date"])
    throw new SeedError(
      "--verify-only requires --reference-date YYYY-MM-DD",
      "use the UTC submission date printed by the original write command",
    );
  const referenceDate = String(params["reference-date"] || today);
  const referenceDay = Date.parse(`${referenceDate}T00:00:00Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(referenceDate) ||
    !Number.isFinite(referenceDay) ||
    new Date(referenceDay).toISOString().slice(0, 10) !== referenceDate ||
    referenceDate > today
  )
    throw new SeedError(
      "--reference-date must be a valid UTC date no later than today",
    );
  if (params["verify-only"] !== true && referenceDate !== today)
    throw new SeedError(
      "New writes require today's UTC --reference-date",
      "past dates are supported only with --verify-only to resume an existing fixture",
    );
  const originalFixture = buildAgentsMvpFixture(
    ctx,
    { ...params, "activity-per-day": activityPerDay, v4: true },
    referenceDay,
  );
  const fixture = {
    ...originalFixture,
    observations: originalFixture.observations.map(publicObservation),
  };
  const batch = ingestionBatch(fixture);
  const submittedEvents = params["verify-only"] === true ? 0 : batch.length;
  const summary: SeedSummary = {
    ...fixture.summary,
    scenario: "agents-mvp-api",
    target: "api",
    params: { ...params, "reference-date": referenceDate },
    counts: {
      ...fixture.summary.counts,
      overlappingRows: fixture.observations.filter(
        (row) =>
          IDENTITY_KEYS.filter((key) => row.metadata?.[key]).length >= 2 &&
          new Set(
            IDENTITY_KEYS.map((key) => row.metadata?.[key]).filter(Boolean),
          ).size === 1,
      ).length,
      syntheticBoundaryRows: fixture.observations.filter(
        (row) => row.metadata?.["scope.name"] === "synthetic-openinference",
      ).length,
      ingestionEvents: batch.length,
      submittedEvents,
    },
  };
  if (ctx.dryRun) return summary;

  const projects = z
    .object({ data: z.array(z.object({ id: z.string() })) })
    .parse(await request(ctx, "/api/public/projects"));
  if (!projects.data.some((project) => project.id === ctx.projectId))
    throw new SeedError(
      "The configured synthetic preview key does not authorize the requested project",
    );
  for (const events of chunk(submittedEvents > 0 ? batch : [], 100)) {
    const result = z
      .object({
        successes: z.array(z.object({ id: z.string(), status: z.number() })),
        errors: z.array(z.unknown()),
      })
      .parse(
        await request(ctx, "/api/public/ingestion", {
          method: "POST",
          body: JSON.stringify({ batch: events }),
        }),
      );
    if (
      result.errors.length > 0 ||
      result.successes.length !== events.length ||
      result.successes.some((event) => event.status >= 300)
    )
      throw new SeedError(
        `Preview ingestion rejected ${result.errors.length} events`,
        "this scenario requires a dual-write preview; events_only deployments reject legacy observation ingestion",
      );
  }

  const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;
  ctx.log(`fixture UTC reference date: ${referenceDate}`);
  ctx.log(
    [
      "resume without writes: pnpm run seed -- agents-mvp-api",
      `--base-url ${quote(ctx.baseUrl)}`,
      `--project ${quote(ctx.projectId)}`,
      `--environment ${quote(ctx.environment)}`,
      `--seed ${ctx.seed}`,
      `--id-prefix ${quote(ctx.idPrefix)}`,
      `--days ${params.days}`,
      `--extra-agents ${params["extra-agents"]}`,
      `--activity-per-day ${activityPerDay}`,
      `--reference-date ${referenceDate}`,
      ...(params["mvp-cases"] === true ? ["--mvp-cases"] : []),
      ...(params["api-key-file"]
        ? [`--api-key-file ${quote(String(params["api-key-file"]))}`]
        : []),
      "--v4 --verify-only",
    ].join(" "),
  );
  ctx.log(
    submittedEvents > 0
      ? "synthetic events accepted; verifying v4 propagation (up to 12 minutes)"
      : "verifying previously submitted synthetic events (up to 12 minutes)",
  );
  const deadline = Date.now() + VERIFY_BUDGET_MS;
  const range = {
    from: iso(fixture.traces.map((trace) => trace.timestamp).sort()[0]),
    to: iso(
      fixture.observations
        .map((observation) => observation.end_time ?? observation.start_time)
        .sort()
        .at(-1)!,
    ),
  };
  const expectedByTrace = new Map(
    fixture.traces.map((trace) => [
      trace.id,
      {
        traces: [trace],
        observations: fixture.observations.filter(
          (observation) => observation.trace_id === trace.id,
        ),
      },
    ]),
  );
  const verifiedTraces = new Map<string, ApiObservation[]>();
  const canaryTraceId = summary.traceIds.at(-1)!;
  let canaryReady = false;
  let mismatch = "waiting for v4 observations";
  do {
    const pending = canaryReady
      ? summary.traceIds.filter((traceId) => !verifiedTraces.has(traceId))
      : [canaryTraceId];
    for (const traceIds of chunk(pending, 3)) {
      const results = await Promise.all(
        traceIds.map(async (traceId) => ({
          traceId,
          rows: await readTrace(ctx, traceId, range, deadline),
        })),
      );
      for (const { traceId, rows } of results) {
        const result = verifyRows(ctx, expectedByTrace.get(traceId)!, rows);
        if (result) mismatch = result;
        else verifiedTraces.set(traceId, rows);
      }
    }
    if (!canaryReady && verifiedTraces.has(canaryTraceId)) {
      canaryReady = true;
      ctx.log("v4 canary ready; verifying remaining traces once");
      continue;
    }
    if (verifiedTraces.size === summary.traceIds.length) {
      const rows = [...verifiedTraces.values()].flat();
      summary.verified = {
        traces: fixture.traces.length,
        observations: fixture.observations.length,
        events: new Set(rows.map((row) => row.id)).size,
        ...(submittedEvents > 0 ? { ingestionEvents: submittedEvents } : {}),
        submittedEvents,
        metadataAndCostRows: fixture.observations.length,
      };
      summary.durationMs = Date.now() - startedAt;
      return summary;
    }
    if (Date.now() >= deadline) break;
    ctx.log(
      `v4 propagation: ${verifiedTraces.size}/${fixture.traces.length} fully verified traces (${canaryReady ? "remaining traces" : "one canary request per poll"})`,
    );
    await new Promise((resolve) =>
      setTimeout(
        resolve,
        Math.min(POLL_INTERVAL_MS, Math.max(0, deadline - Date.now())),
      ),
    );
  } while (Date.now() < deadline);
  throw new SeedError(
    `Preview seed readback did not settle within 12 minutes: ${mismatch}`,
    "inspect preview worker/event propagation health, then rerun the same deterministic seed",
  );
};

export const agentsMvpApiScenario: ScenarioDefinition = {
  name: "agents-mvp-api",
  description:
    "The Agents MVP synthetic fixture through public ingestion, restricted to PR preview hosts. Verifies v4 metadata, parent chains and paid/unknown/free cost after dual-write propagation.",
  target: "api",
  supportsV4: true,
  flags: [
    ...agentsMvpScenario.flags
      .filter(
        (flag) =>
          ![
            "reference-date",
            "verify-only",
            "relations-demo",
            "workflows-per-day",
            "showcase",
          ].includes(flag.flag),
      )
      .map((flag) => {
        if (flag.flag === "days")
          return {
            ...flag,
            default: 6,
            description:
              "completed UTC days, limited to 1–6 to retain legacy trace context",
          };
        if (flag.flag === "activity-per-day")
          return {
            ...flag,
            description:
              "nominal positive executions per completed day (0–100; API-rate-bounded)",
          };
        return flag;
      }),
    {
      flag: "base-url",
      type: "string",
      default: "",
      description: "PR preview origin (or set NEXTAUTH_URL)",
    },
    {
      flag: "api-key-file",
      type: "string",
      default: "",
      description:
        "private JSON containing host, projectId, publicKey and secretKey for a synthetic preview project",
    },
    {
      flag: "verify-only",
      type: "boolean",
      default: false,
      description:
        "verify previously submitted fixture IDs without writes; requires --reference-date",
    },
    {
      flag: "reference-date",
      type: "string",
      default: "",
      description:
        "UTC submission date YYYY-MM-DD; writes default to today, verify-only requires the original date",
    },
  ],
  run,
};
