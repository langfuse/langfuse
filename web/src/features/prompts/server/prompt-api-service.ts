import { prisma } from "@langfuse/shared/src/db";
import {
  type CreatePromptSchema,
  type GetPromptByNameSchema,
  type GetPromptsMetaSchema,
  type Prompt,
  InvalidRequestError,
  LangfuseConflictError,
  LangfuseNotFoundError,
} from "@langfuse/shared";
import type { z } from "zod";

import { auditLog } from "@/src/features/audit-logs/auditLog";
import { type AuthorizationContext } from "@/src/features/auth/policy/types";
import { createPrompt } from "./actions/createPrompt";
import { deletePrompt } from "./actions/deletePrompt";
import { getPromptByName } from "./actions/getPromptByName";
import {
  getPromptsMeta,
  getPromptsMetaWithCursor,
  type GetPromptsMetaCursorParams,
} from "./actions/getPromptsMeta";
import { updatePrompt } from "./actions/updatePrompts";
import {
  authorizeProtectedLabelMutation,
  type ApiKeyProjectContext,
} from "./utils/authorizeProtectedLabelMutation";

type ListPromptsForApiInput = z.infer<typeof GetPromptsMetaSchema> & {
  projectId: string;
};

type GetPromptForApiInput = z.infer<typeof GetPromptByNameSchema> & {
  projectId: string;
};

export const listPromptsForApi = async (input: ListPromptsForApiInput) => {
  return await getPromptsMeta(input);
};

export const listPromptsWithCursorForApi = async (
  input: GetPromptsMetaCursorParams,
) => {
  return await getPromptsMetaWithCursor(input);
};

export const getPromptForApi = async (input: GetPromptForApiInput) => {
  return await getPromptByName(input);
};

export const createPromptForApi = async ({
  context,
  input,
  ctx,
}: {
  context: ApiKeyProjectContext;
  input: z.infer<typeof CreatePromptSchema>;
  ctx: AuthorizationContext;
}) => {
  await authorizeProtectedLabelMutation({
    prisma,
    context,
    ctx,
    labelsToCheck: input.labels ?? [],
    forbiddenErrorMessage:
      "You don't have permission to create a prompt with a protected label. Please contact your project admin for assistance.",
  });

  const createdPrompt = await createPrompt({
    ...input,
    config: input.config ?? {},
    projectId: context.projectId,
    createdBy: "API",
    prisma,
  }).catch((err) => {
    const promptVersionConflictMessage = `Failed to create prompt '${input.name}' due to unique constraint failure. This is likely due to too many concurrent prompt creations for this prompt name. Please add a delay.`;

    if (err instanceof LangfuseConflictError) {
      throw new InvalidRequestError(promptVersionConflictMessage);
    }

    if (
      typeof err === "object" &&
      err?.constructor.name === "PrismaClientKnownRequestError" &&
      "code" in err &&
      // Unique constraint failed: https://www.prisma.io/docs/orm/reference/error-reference#p2002
      err.code === "P2002"
    ) {
      throw new InvalidRequestError(promptVersionConflictMessage);
    }

    throw err;
  });

  await auditLog({
    ctx,
    input: {
      action: "create",
      resourceType: "prompt",
      resourceId: createdPrompt.id,
      projectId: context.projectId,
      orgId: context.orgId,
      after: createdPrompt,
    },
  });

  return createdPrompt;
};

export const updatePromptLabelsForApi = async ({
  context,
  promptName,
  promptVersion,
  newLabels,
  removeLabels = [],
  ctx,
}: {
  context: ApiKeyProjectContext;
  promptName: string;
  promptVersion: number;
  newLabels: string[];
  removeLabels?: string[];
  ctx: AuthorizationContext;
}) => {
  const existingPrompt = await prisma.prompt.findUnique({
    where: {
      projectId_name_version: {
        projectId: context.projectId,
        name: promptName,
        version: promptVersion,
      },
    },
  });

  if (!existingPrompt) {
    throw new LangfuseNotFoundError(
      `Prompt '${promptName}' version ${promptVersion} not found in project`,
    );
  }

  // newLabels are additive; labels already on this version are not a
  // mutation. Moving a protected label onto this version still counts as add.
  const addedLabels = newLabels.filter(
    (label) => !existingPrompt.labels.includes(label),
  );

  await authorizeProtectedLabelMutation({
    prisma,
    context,
    ctx,
    // Check every requested removal, not only labels present in the read
    // above: the label set can change before updatePrompt locks the row.
    labelsToCheck: [...addedLabels, ...removeLabels],
    forbiddenErrorMessage:
      "You don't have permission to add/remove a protected label to/from a prompt. Please contact your project admin for assistance.",
  });

  const updatedPrompt = await updatePrompt({
    promptName,
    projectId: context.projectId,
    promptVersion,
    newLabels,
    removeLabels,
  });

  await auditLog({
    ctx,
    input: {
      action: "update",
      resourceType: "prompt",
      resourceId: updatedPrompt.id,
      projectId: context.projectId,
      orgId: context.orgId,
      before: existingPrompt ?? undefined,
      after: updatedPrompt,
    },
  });

  return { existingPrompt, updatedPrompt } satisfies {
    existingPrompt: Prompt;
    updatedPrompt: Prompt;
  };
};

export const deletePromptForApi = async ({
  context,
  promptName,
  version,
  label,
  ctx,
}: {
  context: ApiKeyProjectContext;
  promptName: string;
  version?: number | null;
  label?: string;
  ctx: AuthorizationContext;
}) => {
  const where = {
    projectId: context.projectId,
    name: promptName,
    ...(version ? { version } : {}),
    ...(label ? { labels: { has: label } } : {}),
  };

  const prompts = await prisma.prompt.findMany({ where });

  await authorizeProtectedLabelMutation({
    prisma,
    context,
    ctx,
    labelsToCheck: prompts.flatMap((prompt) => prompt.labels),
    forbiddenErrorMessage:
      "You don't have permission to delete a prompt with a protected label. Please contact your project admin for assistance.",
  });

  for (const prompt of prompts) {
    await auditLog({
      ctx,
      input: {
        action: "delete",
        resourceType: "prompt",
        resourceId: prompt.id,
        projectId: context.projectId,
        orgId: context.orgId,
        before: prompt,
      },
    });
  }

  await deletePrompt({
    promptName,
    projectId: context.projectId,
    version,
    label,
    promptVersions: prompts,
  });
};
