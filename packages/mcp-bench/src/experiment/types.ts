import type { z } from "zod";
import type { Tier } from "../config/flags.ts";
import type { SeedPayload } from "../seed/otlp.ts";
import type { GradeResult } from "./grading.ts";

export type { Tier };

type QuestionCategory =
  | "lookup"
  | "filter-count"
  | "aggregate"
  | "tool-errors"
  | "scores"
  | "full-text"
  | "multi-step"
  | "cross-model";

/**
 * One benchmark question. `answer` computes the expected answer from the
 * experiment's raw source data (never from Langfuse), so a seeding bug shows
 * up as a wrong answer rather than silently moving the goalposts.
 */
export interface Question<TData, TAnswer = unknown> {
  id: string;
  category: QuestionCategory;
  /** Tiers whose cohort is large enough for the question to be meaningful. */
  tiers: readonly Tier[];
  /** The question text. May depend on the data, e.g. to name a conversation. */
  prompt: (data: TData) => string;
  /** Describes the JSON the agent must return, shown verbatim in the prompt. */
  answerFormat: string;
  answerSchema: z.ZodType<TAnswer>;
  answer: (data: TData) => TAnswer;
  grade: (expected: TAnswer, actual: TAnswer) => GradeResult;
}

export interface SeedContext {
  tier: Tier;
  /** All timestamps are shifted into a window ending here. */
  anchor: Date;
  log: (msg: string) => void;
}

interface SourceInfo {
  /** Free-form provenance, e.g. `{ repo, commit, files }`. Lands in the fixture and run.json. */
  [key: string]: unknown;
}

export interface Experiment<TData = unknown> {
  id: string;
  description: string;
  /** Bump when questions, seed mapping or cohort change in a way that changes answers. */
  version: number;
  /**
   * Name of the Langfuse project that holds this experiment's seeded data.
   * `seed` creates it on the target when it does not exist yet.
   */
  dataProject: string;
  /** MCP tool groups the experiment exercises. */
  focus: readonly string[];
  tiers: readonly Tier[];
  /** Text shown to the agent before every question: what the data is and how it is modelled. */
  context: string;
  source: () => SourceInfo;
  /** Download (cached) and select the tier's cohort. Deterministic. */
  load: (tier: Tier, log: (msg: string) => void) => Promise<TData>;
  /** Stable hash of the selected cohort. */
  cohortHash: (data: TData) => string;
  /** Map the cohort to spans and scores. Deterministic given `anchor`. */
  buildSeed: (data: TData, ctx: SeedContext) => SeedPayload;
  questions: readonly Question<TData, any>[];
}

/** Helper so experiment files get type inference for their questions. */
export function defineQuestion<TData, TAnswer>(
  q: Question<TData, TAnswer>,
): Question<TData, TAnswer> {
  return q;
}
