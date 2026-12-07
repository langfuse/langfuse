import type { LangfuseClient } from "@langfuse/client";
import type { Experiment, Question, Tier } from "../experiment/types.ts";

export function datasetItemId(
  experiment: Experiment,
  question: Question<unknown>,
  tier: Tier,
): string {
  return `${experiment.id}-v${experiment.version}-${question.id}-${tier}`;
}

/**
 * Upsert `mcp-bench/<experiment>/v<N>` with one item per question and tier
 * (prompts and expected answers depend on the tier's cohort). Item ids are
 * deterministic, so repeated runs update instead of duplicating.
 */
export async function upsertDataset(opts: {
  langfuse: LangfuseClient;
  name: string;
  experiment: Experiment;
  tier: Tier;
  items: { question: Question<unknown>; prompt: string; expected: unknown }[];
}): Promise<void> {
  const { langfuse, experiment } = opts;
  await langfuse.api.datasets.create({
    name: opts.name,
    description: experiment.description,
    metadata: {
      experiment: experiment.id,
      version: experiment.version,
      focus: experiment.focus,
    },
  });
  for (const item of opts.items) {
    await langfuse.api.datasetItems.create({
      datasetName: opts.name,
      id: datasetItemId(experiment, item.question, opts.tier),
      input: { prompt: item.prompt },
      expectedOutput: item.expected,
      metadata: {
        questionId: item.question.id,
        category: item.question.category,
        tier: opts.tier,
      },
    });
  }
}
