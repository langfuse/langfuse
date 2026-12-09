import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { paths } from "../paths.ts";
import type { Experiment } from "./types.ts";

export function listExperimentIds(): string[] {
  if (!existsSync(paths.experiments)) return [];
  return readdirSync(paths.experiments)
    .filter((name) =>
      existsSync(join(paths.experiments, name, "experiment.ts")),
    )
    .sort();
}

export async function loadExperiment(id: string): Promise<Experiment> {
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
  return experiment;
}
