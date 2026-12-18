import { type Prompt } from "../../../db";
import type { PromptGraph } from "../../../domain/expandPromptGraph";

export type {
  PartialPrompt,
  PromptGraph,
  PromptReference,
} from "../../../domain/expandPromptGraph";

export type PromptResult = Prompt & {
  resolutionGraph: PromptGraph | null;
};

export type PromptParams = {
  projectId: string;
  promptName: string;
  resolve?: boolean;
} & (
  | { version: number; label: undefined }
  | { version: null | undefined; label: string }
);

export enum PromptServiceMetrics {
  PromptCacheHit = "prompt_cache_hit",
  PromptCacheMiss = "prompt_cache_miss",
}

export type ResolvedPromptGraph = {
  graph: PromptGraph | null;
  resolvedPrompt: Prompt["prompt"];
};
