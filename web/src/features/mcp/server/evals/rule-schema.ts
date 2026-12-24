import { z } from "zod";
import {
  CreateRuleSchema,
  ListRulesSchema,
  RuleAssignmentInputSchema,
  RuleIdSchema,
  RuleMetadataSchema,
  SetRuleEnabledSchema,
  UpdateRuleSchema,
} from "@/src/features/evals/v2/server/rules/ruleTypes";
import {
  ObservationPromptVariableMappingInput,
  PromptVariableMappingRead,
  PromptVariableMappingSource,
  PublicEvaluationRuleTarget,
  PublicEvaluatorType,
} from "@/src/features/public-api/types/evaluation/publicEvalsContract";
import { McpAdvancedFilterBaseSchema } from "../../core/filter-schema";

const RuleFilterBaseSchema = McpAdvancedFilterBaseSchema.describe(
  'Filter condition, e.g. {"column":"version","operator":"=","value":"1.0.0","type":"string"}. Use `key` for object columns such as `metadata`.',
);

const RuleFilterListDescription =
  "Conditions selecting what the rule runs on. An observation rule scores each matching observation; a trace rule scores a trace once when one of its observations matches every condition.";

const EvaluationRuleTargetSchema = PublicEvaluationRuleTarget.extract([
  "observation",
  "trace",
]);

const EvaluationRuleEvaluatorInputBase = {
  evaluationRuleId: RuleIdSchema.shape.ruleId.describe(
    "Stable evaluation rule ID.",
  ),
  evaluatorId: RuleAssignmentInputSchema.shape.evaluatorId.describe(
    "Stable project evaluator ID.",
  ),
};

// The tool boundary speaks the public mapping contract (`variable`/`source`),
// not the stored column ids. Handlers translate via `toStoredMappingList`.
// Discovery schemas cannot contain unions, so every public source shares one
// mapping shape; the service rejects sources the rule's target cannot read.
const VariableMappingSchema = z
  .array(
    ObservationPromptVariableMappingInput.extend({
      source: PromptVariableMappingSource,
    }),
  )
  .describe(
    "Optional rule-specific variable mapping for LLM-as-a-judge and decision-model evaluators. Observation rules read `input`, `output`, `metadata`, or `tool_calls` (experiment rules also `expected_output` and `experiment_item_metadata`); trace rules read `threads`, the trace messages. Omit for code evaluators, whose mapping is managed by Langfuse.",
  );

export const AttachEvaluatorToEvaluationRuleBaseSchema = z.object({
  ...EvaluationRuleEvaluatorInputBase,
  variableMapping: VariableMappingSchema.optional(),
});

export const DetachEvaluatorFromEvaluationRuleInputSchema = z.object(
  EvaluationRuleEvaluatorInputBase,
);

export const EvaluationRuleEvaluatorMutationResponseSchema = z
  .object(EvaluationRuleEvaluatorInputBase)
  .strict();

const EvaluationRuleAssignmentInputSchema = z.object({
  evaluatorId: RuleAssignmentInputSchema.shape.evaluatorId.describe(
    "Stable project evaluator ID.",
  ),
  variableMapping: VariableMappingSchema.optional(),
});

export type EvaluationRuleAssignmentInput = z.infer<
  typeof EvaluationRuleAssignmentInputSchema
>;

const CreateEvaluationRuleTargetSchema =
  EvaluationRuleTargetSchema.optional().describe(
    "What the rule scores: `observation` (default) runs evaluators on individual observations, `trace` runs them once per trace on its messages. Cannot be changed after creation.",
  );

export const CreateEvaluationRuleBaseSchema = CreateRuleSchema.omit({
  projectId: true,
  targetObject: true,
  filter: true,
  evaluatorAssignments: true,
}).extend({
  target: CreateEvaluationRuleTargetSchema,
  evaluatorAssignments: z
    .array(EvaluationRuleAssignmentInputSchema)
    .min(1)
    .max(100),
  filter: z
    .array(RuleFilterBaseSchema)
    .optional()
    .describe(RuleFilterListDescription),
});

export const CreateEvaluationRuleInputSchema = CreateRuleSchema.omit({
  projectId: true,
  targetObject: true,
}).extend({
  target: CreateEvaluationRuleTargetSchema,
  evaluatorAssignments: z
    .array(EvaluationRuleAssignmentInputSchema)
    .min(1)
    .max(100),
  filter: RuleMetadataSchema.shape.filter.optional(),
});

const ListEvaluationRulesTargetSchema =
  EvaluationRuleTargetSchema.optional().describe(
    "Only return rules with this target.",
  );

export const ListEvaluationRulesBaseSchema = ListRulesSchema.omit({
  projectId: true,
  targetObjects: true,
  filter: true,
}).extend({
  target: ListEvaluationRulesTargetSchema,
  filter: z
    .array(RuleFilterBaseSchema)
    .optional()
    .describe("Conditions filtering the returned evaluation rules."),
});

export const ListEvaluationRulesInputSchema = ListRulesSchema.omit({
  projectId: true,
  targetObjects: true,
}).extend({
  target: ListEvaluationRulesTargetSchema,
});

export const EvaluationRuleIdInputSchema = z.object({
  evaluationRuleId: RuleIdSchema.shape.ruleId,
});

// Discovery-facing shape: `filter` is widened to the union-free base schema
// the JSON-schema guard accepts. The strict per-column union is enforced at
// runtime by `UpdateEvaluationRuleInputSchema` below.
export const UpdateEvaluationRuleBaseSchema = UpdateRuleSchema.omit({
  projectId: true,
  ruleId: true,
  filter: true,
  evaluatorMappings: true,
}).extend({
  evaluationRuleId: RuleIdSchema.shape.ruleId,
  filter: z
    .array(RuleFilterBaseSchema)
    .optional()
    .describe(RuleFilterListDescription),
  evaluatorAssignments: z
    .array(EvaluationRuleAssignmentInputSchema)
    .max(100)
    .optional(),
  enabled: SetRuleEnabledSchema.shape.enabled.optional(),
});

export const UpdateEvaluationRuleInputSchema = UpdateRuleSchema.omit({
  projectId: true,
  ruleId: true,
  evaluatorMappings: true,
})
  .extend({
    evaluationRuleId: RuleIdSchema.shape.ruleId,
    filter: RuleMetadataSchema.shape.filter.optional(),
    evaluatorAssignments: z
      .array(EvaluationRuleAssignmentInputSchema)
      .max(100)
      .optional(),
    enabled: SetRuleEnabledSchema.shape.enabled.optional(),
  })
  .refine(
    ({ evaluationRuleId: _, ...patch }) =>
      Object.values(patch).some((value) => value !== undefined),
    { message: "At least one field must be provided" },
  );

/**
 * Explicit response contract so tool output stays stable and cannot leak
 * storage columns or the creator's name and email to the model.
 */
export const EvaluationRuleResponseSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    target: PublicEvaluationRuleTarget.optional(),
    enabled: z.boolean(),
    sampling: z.number(),
    filter: RuleMetadataSchema.shape.filter,
    evaluators: z.array(
      z.object({
        evaluatorId: z.string(),
        evaluatorName: z.string(),
        evaluatorType: PublicEvaluatorType,
        variableMapping: z.array(PromptVariableMappingRead).nullable(),
      }),
    ),
    createdAt: z.date(),
    updatedAt: z.date(),
  })
  .strict();

export const EvaluationRulesResponseSchema = z
  .object({
    data: z.array(EvaluationRuleResponseSchema),
    meta: z.object({
      page: z.number(),
      limit: z.number(),
      totalItems: z.number(),
      totalPages: z.number(),
    }),
  })
  .strict();
