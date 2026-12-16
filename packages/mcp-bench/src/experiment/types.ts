import { z } from "zod";
import type { SeedPayload } from "../seed/otlp.ts";
import type { GradeResult } from "./grading.ts";

/** Data sizes; tiers are nested, so a bigger tier only adds data. */
export const Tier = z.enum(["tiny", "small", "medium", "full"]);
export type Tier = z.infer<typeof Tier>;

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

export interface Experiment<TData = unknown> {
  id: string;
  description: string;
  /** Bump when questions, seed mapping or cohort change in a way that changes answers. */
  version: number;
  /**
   * Base name of the experiment's seeded projects: one per tier, named
   * `<dataProject>-<tier>`, created by `up`, `seed` or `bench`.
   */
  dataProject: string;
  /** MCP tool groups the experiment exercises. */
  focus: readonly string[];
  tiers: readonly Tier[];
  /** Text shown to the agent before every question: what the data is and how it is modelled. */
  context: string;
  /** Download (cached) and select the tier's cohort. Deterministic. */
  load: (tier: Tier, log: (msg: string) => void) => Promise<TData>;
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
