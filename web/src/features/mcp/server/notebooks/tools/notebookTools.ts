import { ForbiddenError } from "@langfuse/shared";
import { OrganizationId, ProjectId } from "@langfuse/shared/rbac";
import { prisma } from "@langfuse/shared/src/db";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { getPoliciesForUser } from "@/src/features/auth/policy/contextResolver";
import {
  notebookDocumentId,
  notebookDocumentLabel,
  notebookDraftSchema,
  notebookVersion,
} from "@/src/features/notebooks/schema";
import {
  publishNotebook,
  readLatestDraft,
  saveDraft,
  validateNotebook,
} from "@/src/features/notebooks/server/notebookService";
import { authorize } from "@/src/features/rbac/authorize";
import { defineTool } from "../../../core/define-tool";
import { UserInputError } from "../../../core/errors";
import type { ServerContext } from "../../../types";

export function haloUser(context: ServerContext) {
  const principal = context.auth?.principal;
  if (
    principal?.kind === "apiKey" &&
    principal.scope === "PROJECT" &&
    principal.presentation === "privateKey" &&
    principal.apiKeyId === context.apiKeyId &&
    principal.boundResource.orgId === context.orgId &&
    principal.boundResource.projectId === context.projectId &&
    principal.isInAppAgentKey &&
    context.inAppAgent
  )
    return principal.userId;
}

function tool<Input, const Name extends string>(options: {
  name: Name;
  description: string;
  schema: z.ZodType<Input>;
  readOnly?: boolean;
  handler: (
    input: Input,
    context: ServerContext,
    userId: string,
  ) => Promise<unknown>;
}) {
  const action = options.readOnly ? "notebooks:read" : "notebooks:CUD";
  const [definition, handler] = defineTool({
    name: options.name,
    description: options.description,
    action,
    baseSchema: options.schema,
    inputSchema: options.schema,
    annotations: { readOnlyHint: options.readOnly ?? false },
    handler: async (input, context) => {
      const userId = haloUser(context);
      if (!userId) throw new ForbiddenError();
      const decision = authorize(
        { policies: [await getPoliciesForUser(prisma, userId)] },
        OrganizationId(context.orgId),
        action,
        ProjectId(context.projectId),
      );
      if (!decision.success) throw decision.error;
      try {
        return await options.handler(input, context, userId);
      } catch (error) {
        if (
          error instanceof TRPCError &&
          ["BAD_REQUEST", "CONFLICT", "NOT_FOUND"].includes(error.code)
        ) {
          throw new UserInputError(error.message);
        }
        throw error;
      }
    },
  });
  return { definition, handler };
}

const notebookRef = z.strictObject({ notebookId: notebookDocumentId });

export const notebookTools = [
  tool({
    name: "get_notebook",
    description:
      "Read the latest revision, its layout, and the documents' JSONL and properties. Use the revision number as baseRevision when editing.",
    schema: notebookRef,
    readOnly: true,
    handler: (input, { projectId }) => readLatestDraft({ ...input, projectId }),
  }),
  tool({
    name: "save_notebook_draft",
    description:
      "Create or edit a notebook by saving a complete new draft revision. For a new notebook, provide title; to edit, provide notebookId and baseRevision. Layout default shows main. Inbox shows documents in documentIds order. Each JSONL line is a block with id, schema and props (text@1 also has content). Supported block schemas: text@1, chart@1, table@1, embed@1, row@1, and disabled button@1. Return the link for the user to review.",
    schema: z.strictObject({
      notebookId: notebookDocumentId.optional(),
      title: notebookDocumentLabel.optional(),
      baseRevision: notebookVersion.optional(),
      layout: z.strictObject({
        kind: z.enum(["default", "inbox"]),
        documentIds: z.array(notebookDocumentId).optional(),
      }),
      documents: z.array(
        z.strictObject({
          documentId: notebookDocumentId,
          title: notebookDocumentLabel,
          properties: z.record(z.string(), z.unknown()).optional(),
          jsonl: z.string(),
        }),
      ),
    }),
    handler: async ({ layout, documents, ...input }, context, userId) => {
      const draft = notebookDraftSchema.parse({
        layout:
          layout.kind === "default"
            ? { kind: "default" }
            : { kind: "inbox", documents: layout.documentIds },
        documents,
      });
      const result = await saveDraft({
        ...input,
        projectId: context.projectId,
        authorId: userId,
        actor: { apiKeyId: context.apiKeyId, orgId: context.orgId },
        draft,
      });
      return {
        ...result,
        url: `/project/${encodeURIComponent(context.projectId)}/notebooks/${result.notebookId}`,
      };
    },
  }),
  tool({
    name: "validate_notebook",
    description:
      "Validate the latest revision and return the revision number and fingerprint that must both be included in a request for approval to publish.",
    schema: notebookRef,
    readOnly: true,
    handler: (input, { projectId }) =>
      validateNotebook({ ...input, projectId }),
  }),
  tool({
    name: "publish_notebook",
    description:
      "Request approval and publish the exact revision and fingerprint returned by validate_notebook. On conflict, revalidate and request fresh approval.",
    schema: notebookRef.extend({
      revision: notebookVersion,
      fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    }),
    handler: (input, context) =>
      publishNotebook({
        ...input,
        projectId: context.projectId,
        actor: { apiKeyId: context.apiKeyId, orgId: context.orgId },
      }),
  }),
] as const;
