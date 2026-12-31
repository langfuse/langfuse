import { z } from "zod";
import { isoDateTime } from "@langfuse/shared";
import {
  TOPICS_SNAPSHOT_MAX_DAYS,
  topicFacetDescriptionSchema,
  topicFacetPromptSchema,
  topicNameSchema,
} from "@/src/features/topics/topicInputSchemas";
import {
  TOPICS_MAX_FACETS_PER_MAP,
  TOPICS_PREVIEW_MAX_DAYS,
  TOPICS_PREVIEW_MAX_EXAMPLES,
  topicFacetOutputConfigSchema,
  topicFacetOutputDefinitionSchema,
  topicFacetRefSchema,
  topicIdSchema,
  topicRuleConfigSchema,
  topicRuleFilterError,
  topicSnapshotSummarizeSchema,
} from "@langfuse/shared/topics";

const requestId = topicIdSchema;
const name = topicNameSchema;
const ifRevision = z.string().min(1).max(128);
const prompt = topicFacetPromptSchema;
// Reject unknown nested fields before applying domain defaults: a typo in a
// label option or display setting must not silently change a paid evaluation.
const labels = topicFacetOutputDefinitionSchema.shape.labels.unwrap();
export const topicDefinitionInput = z.strictObject({
  labels: z
    .strictObject({
      ...labels.shape,
      options: z.array(labels.shape.options.element.strict()),
      shouldAllowMultipleMatches: labels.shape.shouldAllowMultipleMatches
        .unwrap()
        .optional(),
    })
    .optional(),
});
const outputDefinition = topicDefinitionInput
  .pipe(topicFacetOutputDefinitionSchema)
  .nullish();
const { clustering, display } = topicFacetOutputConfigSchema.shape;
// Keep omitted fields absent until PATCH can merge them with the locked facet.
export const topicConfigInput = z.strictObject({
  clustering: z
    .strictObject({
      mode: clustering.unwrap().shape.mode.unwrap().optional(),
    })
    .optional(),
  display: z
    .strictObject({
      hiddenLabels: display.unwrap().shape.hiddenLabels.unwrap().optional(),
      labelColors: display.unwrap().shape.labelColors,
    })
    .optional(),
});
const outputConfig = topicConfigInput
  .pipe(topicFacetOutputConfigSchema)
  .optional();

export const CreateTopicFacetBody = z.strictObject({
  requestId,
  name,
  description: topicFacetDescriptionSchema.default(""),
  prompt,
  outputDefinition,
  outputConfig,
});

export const UpdateTopicFacetBody = z
  .strictObject({
    ifRevision,
    prompt: prompt.optional(),
    outputDefinition,
    outputConfig: topicConfigInput.optional(),
  })
  .refine(
    (input) =>
      input.prompt !== undefined ||
      input.outputDefinition !== undefined ||
      input.outputConfig !== undefined,
    "Provide at least one facet change.",
  );

const filter = topicRuleConfigSchema.shape.filter.superRefine(
  (filters, ctx) => {
    const message = topicRuleFilterError(filters);
    if (message) ctx.addIssue({ code: "custom", message });
  },
);
const sampling = z.number().gt(0).max(1);
const timestamp = isoDateTime({ offset: true }).transform(
  (value) => new Date(value),
);
const windowOfDays = (days: number) =>
  z
    .strictObject({ from: timestamp, to: timestamp })
    .refine(
      ({ from, to }) =>
        from < to && to.getTime() - from.getTime() <= days * 86_400_000,
      `Provide an increasing time range of at most ${days} days.`,
    );
const window = windowOfDays(TOPICS_SNAPSHOT_MAX_DAYS);
const facets = z
  .array(topicFacetRefSchema.strict())
  .min(1)
  .refine(
    (refs) => new Set(refs.map((ref) => ref.facetId)).size === refs.length,
    "Select each facet only once.",
  );
const liveFields = z.strictObject({
  name,
  filter,
  sampling,
  enabled: z.boolean(),
  facetIds: z
    .array(topicIdSchema)
    .min(1)
    .refine(
      (ids) => new Set(ids).size === ids.length,
      "Select each facet only once.",
    ),
});

export const CreateTopicMapBody = z.discriminatedUnion("kind", [
  liveFields.extend({
    kind: z.literal("live"),
    requestId,
    // Patches check against the stored selection so larger maps can shrink.
    facetIds: liveFields.shape.facetIds.max(TOPICS_MAX_FACETS_PER_MAP),
  }),
  z.strictObject({
    kind: z.literal("snapshot"),
    requestId,
    name,
    filter,
    window,
    facets: facets.max(TOPICS_MAX_FACETS_PER_MAP),
    summarize: topicSnapshotSummarizeSchema.strict().optional(),
  }),
]);

export const UpdateTopicMapBody = liveFields
  .partial()
  .extend({ ifRevision })
  .refine(
    (input) =>
      Object.keys(liveFields.shape).some((key) => Object.hasOwn(input, key)),
    "Provide at least one live map change.",
  );

export const RefreshTopicMapBody = z.strictObject({ requestId });
export const RefreshTopicMapResponse = z.strictObject({
  mapId: z.string(),
  availableAt: z.coerce.date().nullable(),
  runs: z.array(z.strictObject({ facetId: z.string(), runId: z.string() })),
});
export const DeleteTopicMapBody = z.strictObject({
  ifRevision,
  confirm: z.literal(true),
});
export const DeleteTopicMapResponse = z.strictObject({ id: z.string() });

export const PreviewTopicMapBody = z.strictObject({
  window: windowOfDays(TOPICS_PREVIEW_MAX_DAYS),
  filter,
  sampling: sampling.optional(),
  sampleLimit: z
    .number()
    .int()
    .min(1)
    .max(TOPICS_PREVIEW_MAX_EXAMPLES)
    .optional(),
  facets: facets.max(50).optional(),
});
export const PreviewTopicMapResponse = z.strictObject({
  matchedTraceCount: z.number().int().nonnegative(),
  sampledTraceCount: z.number().int().nonnegative(),
  traces: z.array(
    z.strictObject({ traceId: z.string(), startTime: z.coerce.date() }),
  ),
  coverage: z.array(
    topicFacetRefSchema
      .extend({ summarizedCount: z.number().int().nonnegative() })
      .strict(),
  ),
});
