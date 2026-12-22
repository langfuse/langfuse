import { z } from "zod";
import type { Prompt } from "@prisma/client";
import { isoDateTime, jsonSchema, optionalJsonParam } from "../../utils/zod";
import {
  arrayOptionsFilter,
  coerceLegacyEmptyMetadataFilters,
  numberFilter,
  stringFilter,
  stringObjectFilter,
  stringOptionsFilter,
  timeFilter,
} from "../../interfaces/filters";
import {
  COMMIT_MESSAGE_MAX_LENGTH,
  PROMPT_LABEL_MAX_LENGTH,
  PROMPT_LABEL_REGEX,
  PROMPT_LABEL_REGEX_ERROR,
  PROMPT_LABELS_MAX_COUNT,
  PROMPT_LABELS_MAX_COUNT_ERROR,
  PROMPT_TAGS_MAX_COUNT,
  PROMPT_TAGS_MAX_COUNT_ERROR,
} from "./constants";
import { PromptChatMessageSchema } from "../../server/llm/types";
import { PromptNameSchema } from "./validation";

export const SingleChatMessageSchema = PromptChatMessageSchema;
export type SingleChatMessage = z.infer<typeof SingleChatMessageSchema>;

export enum PromptType {
  Chat = "chat",

  Text = "text",
}

export const PromptLabelSchema = z
  .string()
  .min(1)
  .max(PROMPT_LABEL_MAX_LENGTH)
  .regex(PROMPT_LABEL_REGEX, PROMPT_LABEL_REGEX_ERROR);

export const PromptTagListSchema = z
  .array(z.string())
  .max(PROMPT_TAGS_MAX_COUNT, PROMPT_TAGS_MAX_COUNT_ERROR);

const CreatePromptLabelListSchema = z
  .array(PromptLabelSchema)
  .max(PROMPT_LABELS_MAX_COUNT, PROMPT_LABELS_MAX_COUNT_ERROR);

const BaseCreateTextPromptSchema = z.object({
  name: PromptNameSchema,
  labels: CreatePromptLabelListSchema.default([]),
  type: z.literal(PromptType.Text).optional(),
  prompt: z.string(),
  config: jsonSchema.nullable().default({}),
  tags: PromptTagListSchema.nullish(),
});

const LegacyCreateTextPromptSchema = BaseCreateTextPromptSchema;

export const CreateTextPromptSchema = BaseCreateTextPromptSchema.extend({
  commitMessage: z.string().max(COMMIT_MESSAGE_MAX_LENGTH).nullish(),
});

const BaseCreateChatPromptSchema = z.object({
  name: PromptNameSchema,
  labels: CreatePromptLabelListSchema.default([]),
  type: z.literal(PromptType.Chat),
  prompt: z.array(PromptChatMessageSchema),
  config: jsonSchema.nullable().default({}),
  tags: PromptTagListSchema.nullish(),
});

const LegacyCreateChatPromptSchema = BaseCreateChatPromptSchema;

export const CreateChatPromptSchema = BaseCreateChatPromptSchema.extend({
  commitMessage: z.string().max(COMMIT_MESSAGE_MAX_LENGTH).nullish(),
});

export const CreatePromptSchema = z.union([
  CreateTextPromptSchema,
  CreateChatPromptSchema,
]);

export type CreatePromptType = z.infer<typeof CreatePromptSchema>;

// TRPC route requires projectId
const CreateTextPromptTRPCSchema = CreateTextPromptSchema.extend({
  projectId: z.string(),
});
const CreateChatPromptTRPCSchema = CreateChatPromptSchema.extend({
  projectId: z.string(),
});
export const CreatePromptTRPCSchema = z.union([
  CreateTextPromptTRPCSchema,
  CreateChatPromptTRPCSchema,
]);

export type CreatePromptTRPCType = z.infer<typeof CreatePromptTRPCSchema>;

const promptFilterSchema = z.preprocess(
  coerceLegacyEmptyMetadataFilters,
  z.array(
    z.discriminatedUnion("type", [
      stringFilter.extend({ column: z.enum(["id", "name", "type"]) }),
      stringOptionsFilter.safeExtend({
        column: z.enum(["id", "name", "type"]),
      }),
      numberFilter.extend({ column: z.literal("version") }),
      timeFilter.extend({ column: z.enum(["createdAt", "updatedAt"]) }),
      arrayOptionsFilter.safeExtend({
        column: z.enum(["labels", "tags"]),
        value: z.array(z.string()).min(1),
      }),
      stringObjectFilter.extend({ column: z.literal("config") }),
    ]),
  ),
);

export const GetPromptsMetaSchema = z.object({
  name: z.string().optional(),
  version: z.coerce.number().int().nullish(),
  label: z.string().optional(),
  tag: z.string().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(10),
  fromUpdatedAt: isoDateTime({ offset: true }).nullish(),
  toUpdatedAt: isoDateTime({ offset: true }).nullish(),
  filter: optionalJsonParam(promptFilterSchema, "filter"),
});

export type GetPromptsMetaType = z.infer<typeof GetPromptsMetaSchema>;

export const GetPromptSchema = z.object({
  name: z.string().transform((v) => decodeURIComponent(v)),
  version: z.coerce.number().int().nullish(),
});

export const GetPromptByNameSchema = z.object({
  promptName: z.string(),
  version: z.coerce.number().int().nullish(),
  label: z.string().optional(),
  resolve: z
    .enum(["true", "false"])
    .nullish()
    .default("true")
    .transform((v) => v === "true"), // Optional, defaults to true for backward compatibility
});

// Without a version or label filter DELETE removes every version, so a filter
// that is given must be a real one ("" coerces to version 0).
export const DeletePromptQuerySchema = GetPromptByNameSchema.extend({
  version: z.coerce.number().int().positive().nullish(),
  label: z.string().min(1).optional(),
});

const BaseTextPromptSchema = z.object({
  id: z.string(),
  createdAt: z.date(),
  updatedAt: z.date(),
  projectId: z.string(),
  createdBy: z.string(),
  version: z.number(),
  name: z.string(),
  labels: z.array(PromptLabelSchema),
  tags: z.array(z.string()),
  type: z.literal(PromptType.Text),
  prompt: z.string(),
  config: jsonSchema,
});

const LegacyTextPromptSchema = BaseTextPromptSchema;

export const TextPromptSchema = BaseTextPromptSchema.extend({
  commitMessage: z.string().max(COMMIT_MESSAGE_MAX_LENGTH).nullish(),
});

export type TextPromptType =
  z.infer<typeof TextPromptSchema> extends Prompt
    ? z.infer<typeof TextPromptSchema>
    : never;

export const BaseChatPromptSchema = z.object({
  id: z.string(),
  createdAt: z.date(),
  updatedAt: z.date(),
  projectId: z.string(),
  createdBy: z.string(),
  version: z.number(),
  name: z.string(),
  tags: z.array(z.string()),
  labels: z.array(PromptLabelSchema),
  type: z.literal(PromptType.Chat),
  prompt: z.array(PromptChatMessageSchema),
  config: jsonSchema,
});

const LegacyChatPromptSchema = BaseChatPromptSchema;

export const ChatPromptSchema = BaseChatPromptSchema.extend({
  commitMessage: z.string().max(COMMIT_MESSAGE_MAX_LENGTH).nullish(),
});

export type ChatPromptType =
  z.infer<typeof ChatPromptSchema> extends Prompt
    ? z.infer<typeof ChatPromptSchema>
    : never;

export const PromptSchema = z.union([TextPromptSchema, ChatPromptSchema]);
export type ValidatedPrompt = z.infer<typeof PromptSchema>;

// Backward compat for V1 prompts endpoint
export const LegacyCreatePromptSchema = z.union([
  LegacyCreateTextPromptSchema.extend({ isActive: z.boolean() }),
  LegacyCreateChatPromptSchema.extend({ isActive: z.boolean() }),
]);
export const LegacyPromptSchema = z.union([
  LegacyTextPromptSchema.extend({ isActive: z.boolean() }),
  LegacyChatPromptSchema.extend({ isActive: z.boolean() }),
]);
export type LegacyValidatedPrompt = z.infer<typeof LegacyPromptSchema>;
