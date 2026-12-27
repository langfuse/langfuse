import { z } from "zod";
import { sleep } from "../http.ts";
import { Tier, type Experiment } from "../experiment/types.ts";
import {
  baseUrl,
  newProjectKeys,
  type ProjectKeys,
  type Target,
} from "../target.ts";
import { sendSpans, type SeedCounts, type SeedPayload } from "./otlp.ts";
import {
  BENCH_KEY_NOTE,
  metricValue,
  PublicApi,
  type MetricsView,
} from "./public-api.ts";

const DAY_MS = 24 * 60 * 60 * 1000;
/** Margin past now, so clock skew between this machine and the target never drops a row. */
const WINDOW_MARGIN_MS = 60 * 60 * 1000;
const INGESTION_TIMEOUT_MS = 15 * 60 * 1000;

/** Anchor for a new seed: one day ago, rounded to the second. */
function defaultAnchor(): Date {
  return new Date(Math.floor((Date.now() - DAY_MS) / 1000) * 1000);
}

export interface SeededProject {
  id: string;
  name: string;
  keys: ProjectKeys;
}

/** Keys from earlier runs older than this are revoked; newer ones may be in use. */
const STALE_KEY_MS = 24 * 60 * 60_000;

/** A project in the target's organization, with a new API key on it. */
async function withNewKey(
  org: PublicApi,
  project: { id: string; name: string },
): Promise<SeededProject> {
  const stale = (await org.projectApiKeys(project.id)).filter(
    (k) =>
      k.note === BENCH_KEY_NOTE &&
      Date.now() - Date.parse(k.createdAt) > STALE_KEY_MS,
  );
  for (const k of stale) await org.deleteProjectApiKey(project.id, k.id);
  const keys = newProjectKeys();
  await org.createProjectApiKey(project.id, keys);
  return { ...project, keys };
}

function orgApi(target: Target): PublicApi {
  return new PublicApi(baseUrl(target), target.orgKeys);
}

/** The Langfuse project holding one tier of an experiment. */
export function seededProjectName(
  experiment: Pick<Experiment, "dataProject">,
  tier: Tier,
): string {
  return `${experiment.dataProject}-${tier}`;
}

const DELETE_TIMEOUT_MS = 120_000;

/** Project deletion is asynchronous; a new project needs the name to be free. */
async function waitUntilDeleted(org: PublicApi, name: string): Promise<void> {
  const deadline = Date.now() + DELETE_TIMEOUT_MS;
  while ((await org.orgProjects()).some((p) => p.name === name)) {
    if (Date.now() > deadline) {
      throw new Error(
        `Project ${name} was still listed ${DELETE_TIMEOUT_MS / 1000}s after deleting it.`,
      );
    }
    await sleep(2000);
  }
}

/** What a seeded project records about its seed, in its project metadata. */
const SeedRecord = z.object({
  experiment: z.string(),
  experimentVersion: z.number(),
  tier: Tier,
  anchor: z.iso.datetime(),
});
type SeedRecord = z.infer<typeof SeedRecord>;

/**
 * What the project holds now, over all time: rows an agent adds during a run
 * (e.g. a score created through MCP, timestamped now) count as a mismatch.
 */
async function liveCounts(api: PublicApi): Promise<SeedCounts> {
  const range = {
    fromTimestamp: new Date(0).toISOString(),
    toTimestamp: new Date(Date.now() + WINDOW_MARGIN_MS).toISOString(),
  };
  const scoreCount = (view: MetricsView) =>
    api.metrics({
      view,
      metrics: [{ measure: "count", aggregation: "count" }],
      ...range,
    });
  const [byType, traces, ...scoreViews] = await Promise.all([
    api.metrics({
      view: "observations",
      dimensions: [{ field: "type" }],
      metrics: [{ measure: "count", aggregation: "count" }],
      ...range,
    }),
    api.metrics({
      view: "observations",
      metrics: [{ measure: "traceId", aggregation: "uniq" }],
      ...range,
    }),
    scoreCount("scores-numeric"),
    scoreCount("scores-categorical"),
    scoreCount("scores-boolean"),
  ]);
  const observationsByType: Record<string, number> = {};
  for (const row of byType) {
    const type = String(row.type ?? "unknown").toLowerCase();
    observationsByType[type] = metricValue(row, "count");
  }
  return {
    traces: traces[0] ? metricValue(traces[0], "traceId") : 0,
    observations: Object.values(observationsByType).reduce((a, b) => a + b, 0),
    scores: scoreViews.reduce(
      (sum, rows) => sum + (rows[0] ? metricValue(rows[0], "count") : 0),
      0,
    ),
    observationsByType,
  };
}

function countsMatch(expected: SeedCounts, live: SeedCounts): boolean {
  return (
    expected.traces === live.traces &&
    expected.observations === live.observations &&
    expected.scores === live.scores
  );
}

function describeCounts(c: SeedCounts): string {
  const types = Object.entries(c.observationsByType)
    .sort()
    .map(([k, v]) => `${k}=${v}`)
    .join(" ");
  return `traces=${c.traces} observations=${c.observations} (${types}) scores=${c.scores}`;
}

/**
 * Send a seed payload's spans and scores to one project, then wait until
 * ingestion (queued and asynchronous) has caught up.
 */
async function sendPayload(opts: {
  target: Target;
  keys: ProjectKeys;
  payload: SeedPayload;
  experimentId: string;
  log: (msg: string) => void;
}): Promise<void> {
  const { payload, log } = opts;
  const url = baseUrl(opts.target);
  const api = new PublicApi(url, opts.keys);
  log(
    `Sending ${payload.spans.length} spans and ${payload.scores.length} scores…`,
  );
  await sendSpans({
    baseUrl: url,
    keys: opts.keys,
    spans: payload.spans,
    serviceName: `mcp-bench-seed/${opts.experimentId}`,
    log,
  });
  for (let i = 0; i < payload.scores.length; i += 500) {
    await api.createScores(payload.scores.slice(i, i + 500));
  }
  const deadline = Date.now() + INGESTION_TIMEOUT_MS;
  let live: SeedCounts | undefined;
  let lastLine = "";
  while (Date.now() < deadline) {
    live = await liveCounts(api);
    if (countsMatch(payload.expected, live)) {
      log(`Seeded: ${describeCounts(live)}`);
      return;
    }
    const line = describeCounts(live);
    if (line !== lastLine) log(`  ingested so far: ${line}`);
    lastLine = line;
    await sleep(3000);
  }
  throw new Error(
    `Seed did not converge in ${INGESTION_TIMEOUT_MS / 1000}s.\n` +
      `  expected: ${describeCounts(payload.expected)}\n` +
      `  live:     ${live ? describeCounts(live) : "(no response)"}`,
  );
}

/**
 * Make sure the project for one tier of an experiment holds exactly that
 * tier's data, and return it with a new API key, the data and the seed. The
 * seed's anchor is kept in the project's metadata, so a later run rebuilds
 * the same timestamps; a project that does not match (other experiment
 * version, missing or extra data) is replaced by a freshly seeded one.
 */
export async function ensureSeeded<TData>(opts: {
  target: Target;
  experiment: Experiment<TData>;
  tier: Tier;
  log: (msg: string) => void;
}): Promise<{ project: SeededProject; data: TData; payload: SeedPayload }> {
  const { target, experiment, tier, log } = opts;
  if (!experiment.tiers.includes(tier)) {
    throw new Error(`Experiment ${experiment.id} has no tier "${tier}"`);
  }
  const name = seededProjectName(experiment, tier);
  const data = await experiment.load(tier, log);
  const org = orgApi(target);

  const existing = (await org.orgProjects()).find((p) => p.name === name);
  if (existing) {
    const project = await withNewKey(org, existing);
    const api = new PublicApi(baseUrl(target), project.keys);
    const record = SeedRecord.safeParse(
      (await api.project()).metadata?.mcpBench,
    );
    if (
      record.success &&
      record.data.experiment === experiment.id &&
      record.data.experimentVersion === experiment.version
    ) {
      const payload = experiment.buildSeed(data, {
        tier,
        anchor: new Date(record.data.anchor),
        log,
      });
      const live = await liveCounts(api);
      if (countsMatch(payload.expected, live)) {
        log(`${name} is seeded (${describeCounts(live)}).`);
        return { project, data, payload };
      }
    }
    log(`Replacing ${name}: it does not hold this seed.`);
    await org.deleteProject(existing.id);
    await waitUntilDeleted(org, name);
  }

  const anchor = defaultAnchor();
  const payload = experiment.buildSeed(data, { tier, anchor, log });
  const record: SeedRecord = {
    experiment: experiment.id,
    experimentVersion: experiment.version,
    tier,
    anchor: anchor.toISOString(),
  };
  log(`Seeding ${name}…`);
  const project = await withNewKey(
    org,
    await org.createProject(name, { mcpBench: record }),
  );
  await sendPayload({
    target,
    keys: project.keys,
    payload,
    experimentId: experiment.id,
    log,
  });
  return { project, data, payload };
}
