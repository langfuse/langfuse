import type {
  DecisionModelQuestions,
  EvalTemplateSourceCodeLanguage,
  EvalTemplateType,
  EvaluatorPromptMessage,
  experimentTargetEvalVariableColumns,
  PersistedEvalOutputDefinition,
} from "@langfuse/shared";

import type { NormalizedEvaluatorDefinition } from "@/src/features/evals/v2/server/evaluators/evaluatorTypes";

/** Observation column a managed template variable maps to by default. */
type ObservationColumnId =
  (typeof experimentTargetEvalVariableColumns)[number]["id"];

export type EvaluatorSetupDraft = {
  name: string;
  description: string | null;
  definition: NormalizedEvaluatorDefinition;
  sourceCodeDrafts?: Partial<Record<EvalTemplateSourceCodeLanguage, string>>;
};

export type ManagedTemplate = {
  key: string;
  name: string;
  categories: string[];
  icon: string;
  description: string;
  maintainer: string;
  /**
   * Default evaluation scope for the template. Set `"trace"` only when the
   * evaluator needs the full trace execution context to assess; otherwise
   * defaults to `"observation"`.
   */
  target?: "observation" | "trace";
  /** Sample scores shown on the gallery card, as `name: value` chips. */
  previewScores: Array<{ name: string; value: string }>;
  evaluator:
    | {
        type: Extract<EvalTemplateType, "LLM_AS_JUDGE">;
        promptMessages: EvaluatorPromptMessage[];
        variables: Array<{
          name: string;
          defaultMapping: { field: ObservationColumnId };
          /** Overrides the default `$[0].messages` selector when opened on a trace target (`null` selects all threads). */
          traceDefaultMapping?: { jsonSelector: string | null };
        }>;
        outputDefinition: PersistedEvalOutputDefinition;
      }
    | {
        type: Extract<EvalTemplateType, "CODE">;
        language: EvalTemplateSourceCodeLanguage;
        source: string;
        /** Companion template implementations keyed by language (e.g. Python alongside TypeScript). */
        sourceByLanguage?: Partial<
          Record<EvalTemplateSourceCodeLanguage, string>
        >;
      }
    | {
        type: Extract<EvalTemplateType, "DECISION_MODEL">;
        questions: DecisionModelQuestions;
        state: Array<{
          key: string;
          defaultMapping: { field: ObservationColumnId };
          /** Overrides the default `$[0].messages` selector when opened on a trace target (`null` selects all threads). */
          traceDefaultMapping?: { jsonSelector: string | null };
        }>;
      };
};

/** One of the project's own saved evaluators. */
export type CustomEvaluatorTemplate = {
  id: string;
  name: string;
  description?: string | null;
  type: EvalTemplateType;
  sourceCodeLanguage?: EvalTemplateSourceCodeLanguage | null;
  updatedAt: Date;
  version: number;
  createdByUser?: { name: string | null; email: string | null } | null;
};

/**
 * Gallery entries come from two places that share no storage: the managed
 * catalog that ships with Langfuse, and the project's saved evaluators. The
 * container passes each in already tagged, so nothing has to infer provenance
 * from the absence of database columns.
 */
export type GalleryTemplate =
  | ({ source: "managed" } & ManagedTemplate)
  | ({ source: "custom" } & CustomEvaluatorTemplate);

export type GalleryNavigationItem = {
  key: string;
  label: string;
  count?: number;
};

export type GallerySection = {
  key: string;
  label: string;
  description: string;
  templates: GalleryTemplate[];
  totalCount?: number;
};
