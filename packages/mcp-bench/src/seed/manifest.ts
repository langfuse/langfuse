import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { Tier } from "../config/flags.ts";
import { ensureDir, paths } from "../paths.ts";

const Counts = z.object({
  traces: z.number(),
  observations: z.number(),
  scores: z.number(),
  observationsByType: z.record(z.string(), z.number()),
});

/**
 * What was seeded into a target's data project. The runner refuses to start
 * when this does not match the live project, so results are only ever
 * produced against a known dataset.
 */
export const Fixture = z.object({
  schemaVersion: z.literal(1),
  target: z.string(),
  experiment: z.object({
    id: z.string(),
    version: z.number(),
    hash: z.string(),
  }),
  source: z.record(z.string(), z.unknown()),
  tier: Tier,
  cohortHash: z.string(),
  anchor: z.iso.datetime(),
  window: z.object({ from: z.iso.datetime(), to: z.iso.datetime() }),
  counts: Counts,
  projectId: z.string(),
  seededAt: z.iso.datetime(),
});
export type Fixture = z.infer<typeof Fixture>;

function fixturePath(target: string, experimentId: string): string {
  return join(paths.fixtures, target, experimentId, "fixture.json");
}

export function readFixture(
  target: string,
  experimentId: string,
): Fixture | undefined {
  const file = fixturePath(target, experimentId);
  if (!existsSync(file)) return undefined;
  return Fixture.parse(JSON.parse(readFileSync(file, "utf8")));
}

export function writeFixture(fixture: Fixture): string {
  const file = fixturePath(fixture.target, fixture.experiment.id);
  ensureDir(join(file, ".."));
  writeFileSync(file, JSON.stringify(fixture, null, 2) + "\n");
  return file;
}
