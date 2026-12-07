import { baseUrl, loadTarget, projectKeys } from "../config/targets.ts";
import type { Tier } from "../config/flags.ts";
import { dataProjectName, loadExperiment } from "../experiment/registry.ts";
import { readFixture, writeFixture, type Fixture } from "./manifest.ts";
import { sendSpans } from "./otlp.ts";
import { ensureProject } from "./project.ts";
import { PublicApi } from "./public-api.ts";
import {
  countsMatch,
  describeCounts,
  liveCounts,
  waitForCounts,
} from "./verify.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

export interface SeedOptions {
  target: string;
  experiment: string;
  tier: Tier;
  /** ISO time; defaults to the previous fixture's anchor, else now - 1 day. */
  anchor?: string;
  force: boolean;
  timeoutS: number;
  log: (msg: string) => void;
}

export async function seed(opts: SeedOptions): Promise<Fixture> {
  const { log } = opts;
  const { experiment, hash } = await loadExperiment(opts.experiment);
  if (!experiment.tiers.includes(opts.tier)) {
    throw new Error(`Experiment ${experiment.id} has no tier "${opts.tier}"`);
  }
  const target = await ensureProject(
    loadTarget(opts.target),
    dataProjectName(experiment),
    log,
  );
  const keys = projectKeys(target, dataProjectName(experiment));
  const api = new PublicApi(baseUrl(target), keys);
  const project = await api.project();
  const previous = readFixture(target.name, experiment.id);

  const anchor = new Date(
    opts.anchor ??
      previous?.anchor ??
      new Date(Math.floor((Date.now() - DAY_MS) / 1000) * 1000).toISOString(),
  );
  log(`Loading ${experiment.id} tier ${opts.tier}…`);
  const data = await experiment.load(opts.tier, log);
  const cohortHash = experiment.cohortHash(data);
  const payload = experiment.buildSeed(data, { tier: opts.tier, anchor, log });
  log(`Seed: ${describeCounts(payload.expected)}`);

  const live = await liveCounts(api, payload.window);
  if (
    !opts.force &&
    countsMatch(payload.expected, live) &&
    previous?.cohortHash === cohortHash
  ) {
    log(
      "Data project already matches this seed; nothing to send (use --force to resend).",
    );
  } else {
    if (live.traces > payload.expected.traces) {
      throw new Error(
        `Data project ${project.name} already holds ${live.traces} traces in the seed window, ` +
          `more than this tier's ${payload.expected.traces}. Run \`pnpm --filter @repo/mcp-bench cli reset\` first.`,
      );
    }
    log(
      `Sending ${payload.spans.length} spans to ${project.name} (${project.id})…`,
    );
    await sendSpans({
      baseUrl: baseUrl(target),
      keys,
      spans: payload.spans,
      serviceName: `mcp-bench-seed/${experiment.id}`,
      log,
    });
    log(`Sending ${payload.scores.length} scores…`);
    for (let i = 0; i < payload.scores.length; i += 500) {
      await api.createScores(payload.scores.slice(i, i + 500));
    }
    log("Waiting for ingestion to catch up…");
    await waitForCounts({
      api,
      expected: payload.expected,
      window: payload.window,
      timeoutMs: opts.timeoutS * 1000,
      log,
    });
  }

  const fixture: Fixture = {
    schemaVersion: 1,
    target: target.name,
    experiment: { id: experiment.id, version: experiment.version, hash },
    source: experiment.source(),
    tier: opts.tier,
    cohortHash,
    anchor: anchor.toISOString(),
    window: {
      from: new Date(payload.window.fromMs).toISOString(),
      to: new Date(payload.window.toMs).toISOString(),
    },
    counts: payload.expected,
    projectId: project.id,
    seededAt: new Date().toISOString(),
  };
  const file = writeFixture(fixture);
  log(`Seeded and verified. Fixture: ${file}`);
  return fixture;
}
