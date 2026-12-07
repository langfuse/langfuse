import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { paths } from "../paths.ts";
import type { Experiment } from "./types.ts";

export interface LoadedExperiment {
  experiment: Experiment;
  dir: string;
  /** sha256 over the experiment's source files (tests and docs excluded). */
  hash: string;
}

export function listExperimentIds(): string[] {
  if (!existsSync(paths.experiments)) return [];
  return readdirSync(paths.experiments)
    .filter((name) =>
      existsSync(join(paths.experiments, name, "experiment.ts")),
    )
    .sort();
}

export async function loadExperiment(id: string): Promise<LoadedExperiment> {
  const ids = listExperimentIds();
  if (!ids.includes(id)) {
    throw new Error(
      `Unknown experiment "${id}". Available: ${ids.join(", ") || "(none)"}`,
    );
  }
  const dir = join(paths.experiments, id);
  const mod = (await import(
    pathToFileURL(join(dir, "experiment.ts")).href
  )) as { default?: Experiment };
  const experiment = mod.default;
  if (!experiment || experiment.id !== id) {
    throw new Error(
      `${dir}/experiment.ts must default-export an experiment with id "${id}".`,
    );
  }
  return { experiment, dir, hash: hashExperimentSources(dir) };
}

function hashExperimentSources(dir: string): string {
  const files: string[] = [];
  const walk = (d: string) => {
    for (const name of readdirSync(d).sort()) {
      const full = join(d, name);
      if (statSync(full).isDirectory()) {
        if (name !== "test" && name !== "node_modules") walk(full);
      } else if (name.endsWith(".ts")) {
        files.push(full);
      }
    }
  };
  walk(dir);
  const h = createHash("sha256");
  for (const f of files) {
    h.update(relative(dir, f));
    h.update("\0");
    h.update(readFileSync(f));
    h.update("\0");
  }
  return h.digest("hex").slice(0, 16);
}

export function datasetName(experiment: Experiment): string {
  return `mcp-bench/${experiment.id}/v${experiment.version}`;
}

export function dataProjectName(experiment: Experiment): string {
  return experiment.dataProject;
}
