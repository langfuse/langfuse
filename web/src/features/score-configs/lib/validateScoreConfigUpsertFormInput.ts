/* eslint-disable @repo/no-length-as-boolean */
import {
  NumericConfigFields,
  SCORE_CONFIG_NAME_MAX_LENGTH,
  CategoricalConfigFields,
  BooleanConfigFields,
  TextConfigFields,
  validateNumericRangeFields,
} from "@langfuse/shared";
import { z } from "zod";
import { type CreateConfig, type UpdateConfig } from "./upsertFormTypes";

const ScoreConfigBaseSchema = z.object({
  name: z.string().min(1).max(SCORE_CONFIG_NAME_MAX_LENGTH),
  description: z.string().optional(),
});

// Validation-only schema without metadata fields (ids, timestamps etc.)
const ScoreConfigValidationSchema = ScoreConfigBaseSchema.and(
  z
    .discriminatedUnion("dataType", [
      NumericConfigFields,
      CategoricalConfigFields,
      BooleanConfigFields,
      TextConfigFields,
    ])
    .superRefine(validateNumericRangeFields),
);

/** Throws a `ZodError` when the values break the shared score config rules. */
export const validateScoreConfigUpsertFormInput = (
  values: CreateConfig | UpdateConfig,
): void => {
  ScoreConfigValidationSchema.parse({
    ...values,
    categories: values.categories?.length ? values.categories : undefined,
  });
};
