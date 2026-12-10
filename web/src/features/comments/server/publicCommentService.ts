import { v4 } from "uuid";
import type { z } from "zod";

import { auditLog } from "@/src/features/audit-logs/auditLog";
import { validateCommentReferenceObject } from "@/src/features/comments/validateCommentReferenceObject";
import type {
  GetCommentV1Query,
  GetCommentsV1Query,
  PostCommentsV1Body,
} from "@/src/features/public-api/types/comments";
import {
  extractUniqueMentionedUserIds,
  sanitizeMentions,
} from "@/src/features/comments/lib/mentionParser";
import {
  InvalidRequestError,
  LangfuseNotFoundError,
  Prisma,
} from "@langfuse/shared";
import { prisma } from "@langfuse/shared/src/db";
import { getUserProjectRoles } from "@langfuse/shared/src/server";

type CommentAuditScope = {
  projectId: string;
  orgId: string;
  apiKeyId: string;
};

type CreateCommentInput = {
  input: z.infer<typeof PostCommentsV1Body>;
  auditScope: CommentAuditScope;
};

type ListCommentsInput = z.infer<typeof GetCommentsV1Query> & {
  projectId: string;
};

type GetCommentInput = z.infer<typeof GetCommentV1Query> & {
  projectId: string;
};

// Exclude inline positioning fields from public API.
const toPublicComment = (comment: {
  id: string;
  projectId: string;
  createdAt: Date;
  updatedAt: Date;
  objectType: "TRACE" | "OBSERVATION" | "SESSION" | "PROMPT";
  objectId: string;
  content: string;
  authorUserId: string | null;
}) => ({
  id: comment.id,
  projectId: comment.projectId,
  createdAt: comment.createdAt,
  updatedAt: comment.updatedAt,
  objectType: comment.objectType,
  objectId: comment.objectId,
  content: comment.content,
  authorUserId: comment.authorUserId,
});

const getCommentRecordOrThrow = async ({
  projectId,
  commentId,
}: GetCommentInput) => {
  const comment = await prisma.comment.findUnique({
    where: {
      id: commentId,
      projectId,
    },
  });

  if (!comment) {
    throw new LangfuseNotFoundError(
      "Comment not found within authorized project",
    );
  }

  return comment;
};

// The public API accepts a client-supplied authorUserId, so we must verify that
// the author is a member of the authenticated project's organization. Otherwise
// any project write key could attribute comments to arbitrary users.
// The message is identical for unknown and out-of-scope users so that the
// endpoint does not disclose whether a given user id exists.
const throwIfAuthorNotInOrganization = async ({
  authorUserId,
  orgId,
}: {
  authorUserId: string;
  orgId: string;
}) => {
  const membership = await prisma.organizationMembership.findFirst({
    where: { orgId, userId: authorUserId },
    select: { id: true },
  });

  if (!membership) {
    throw new InvalidRequestError(
      "authorUserId must belong to a member of the organization that owns the authenticated project.",
    );
  }
};

// Mentions render as badges in the UI, so validate them against project
// members and normalize display names, exactly as comments created in the UI.
const sanitizeCommentMentions = async ({
  content,
  projectId,
  orgId,
}: {
  content: string;
  projectId: string;
  orgId: string;
}) => {
  const mentionedUserIds = extractUniqueMentionedUserIds(content);
  if (mentionedUserIds.length === 0) return content;

  const projectMembers = await getUserProjectRoles({
    projectId,
    orgId,
    searchFilter: Prisma.empty,
    filterCondition: [
      {
        column: "userId",
        operator: "any of",
        value: mentionedUserIds,
        type: "stringOptions",
      },
    ],
    orderBy: Prisma.empty,
  });

  return sanitizeMentions(content, projectMembers).sanitizedContent;
};

export const createCommentForApi = async ({
  input,
  auditScope,
}: CreateCommentInput) => {
  if (input.authorUserId != null) {
    await throwIfAuthorNotInOrganization({
      authorUserId: input.authorUserId,
      orgId: auditScope.orgId,
    });
  }

  const result = await validateCommentReferenceObject({
    ctx: { prisma, auth: { scope: { projectId: auditScope.projectId } } },
    input: {
      ...input,
      projectId: auditScope.projectId,
    },
  });

  if (result.errorMessage) {
    throw new LangfuseNotFoundError(result.errorMessage);
  }

  // Mentions are validated like in the UI, but no notifications are sent.
  // Inline positioning is not supported on the public API.
  const content = await sanitizeCommentMentions({
    content: input.content,
    projectId: auditScope.projectId,
    orgId: auditScope.orgId,
  });

  const comment = await prisma.comment.create({
    data: {
      content,
      objectId: input.objectId,
      objectType: input.objectType,
      authorUserId: input.authorUserId,
      id: v4(),
      projectId: auditScope.projectId,
    },
  });

  await auditLog({
    action: "create",
    resourceType: "comment",
    resourceId: comment.id,
    projectId: auditScope.projectId,
    orgId: auditScope.orgId,
    apiKeyId: auditScope.apiKeyId,
    after: comment,
  });

  return { id: comment.id };
};

export const listCommentsForApi = async ({
  projectId,
  objectType,
  objectId,
  authorUserId,
  limit,
  page,
}: ListCommentsInput) => {
  const where = {
    projectId,
    objectType: objectType ?? undefined,
    objectId: objectId ?? undefined,
    authorUserId: authorUserId ?? undefined,
  };

  const [comments, totalItems] = await Promise.all([
    prisma.comment.findMany({
      where,
      take: limit,
      skip: (page - 1) * limit,
    }),
    prisma.comment.count({ where }),
  ]);

  return {
    data: comments.map(toPublicComment),
    meta: {
      page,
      limit,
      totalItems,
      totalPages: Math.ceil(totalItems / limit),
    },
  };
};

export const getCommentForApi = async ({
  projectId,
  commentId,
}: GetCommentInput) => {
  const comment = await getCommentRecordOrThrow({ projectId, commentId });
  return toPublicComment(comment);
};
