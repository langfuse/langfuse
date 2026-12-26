import { env } from "../../env";
import {
  logger,
  sendCommentMentionEmail,
  getObservationById,
} from "@langfuse/shared/src/server";
import { prisma } from "@langfuse/shared/src/db";
import { Prisma } from "@langfuse/shared";
import { getUserProjectRoles } from "@langfuse/shared/src/server";
import { type NotificationEventType } from "@langfuse/shared/src/server";

type CommentMentionPayload = Omit<
  Extract<NotificationEventType, { type: "COMMENT_MENTION" }>,
  "type"
>;

async function buildCommentLink(opts: {
  baseUrl: string;
  projectId: string;
  comment: {
    objectType: "OBSERVATION" | "PROMPT" | "TRACE" | "SESSION";
    objectId: string;
  };
  commentId: string;
  userIdForLogging: string;
}): Promise<string | null> {
  const { baseUrl, projectId, comment, commentId, userIdForLogging } = opts;
  const commonParams = `comments=open&commentObjectType=${encodeURIComponent(comment.objectType)}&commentObjectId=${encodeURIComponent(comment.objectId)}`;

  switch (comment.objectType) {
    case "OBSERVATION": {
      // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
      const observation = await getObservationById({
        id: comment.objectId,
        projectId,
      });
      if (!observation || !observation.traceId) {
        logger.warn(
          `Observation ${comment.objectId} not found or has no traceId. Skipping notification for user ${userIdForLogging}.`,
        );
        return null;
      }
      return `${baseUrl}/project/${encodeURIComponent(projectId)}/traces/${encodeURIComponent(observation.traceId)}?observation=${encodeURIComponent(comment.objectId)}&${commonParams}#comment-${encodeURIComponent(commentId)}`;
    }
    case "PROMPT": {
      const prompt = await prisma.prompt.findUnique({
        where: { id: comment.objectId, projectId },
        select: { name: true, version: true },
      });
      if (!prompt) {
        logger.warn(
          `Prompt ${comment.objectId} not found. Skipping notification for user ${userIdForLogging}.`,
        );
        return null;
      }
      const encodedPromptName = encodeURIComponent(prompt.name);
      return `${baseUrl}/project/${encodeURIComponent(projectId)}/prompts/${encodedPromptName}?version=${encodeURIComponent(prompt.version)}&${commonParams}#comment-${encodeURIComponent(commentId)}`;
    }
    case "TRACE":
    case "SESSION":
    default: {
      return `${baseUrl}/project/${encodeURIComponent(projectId)}/${encodeURIComponent(comment.objectType.toLowerCase())}s/${encodeURIComponent(comment.objectId)}?${commonParams}#comment-${encodeURIComponent(commentId)}`;
    }
  }
}

export async function handleCommentMentionNotification(
  payload: CommentMentionPayload,
) {
  const { commentId, projectId, mentionedUserIds } = payload;

  logger.info(
    `Processing comment mention notification for comment ${commentId} in project ${projectId}`,
  );

  try {
    // CRITICAL: Always include projectId in query to prevent cross-project data leakage
    const comment = await prisma.comment.findFirst({
      where: {
        id: commentId,
        projectId: projectId, // Must match projectId from payload
      },
      include: {
        project: {
          select: {
            id: true,
            name: true,
            orgId: true,
          },
        },
      },
    });

    if (!comment) {
      logger.warn(
        `Comment ${commentId} not found in project ${projectId}. Skipping notification processing.`,
      );
      return;
    }

    const allUserIds = comment.authorUserId
      ? [comment.authorUserId, ...mentionedUserIds]
      : mentionedUserIds;

    const projectUsers = await getUserProjectRoles({
      projectId: projectId,
      orgId: comment.project.orgId,
      filterCondition: [
        {
          column: "userId",
          operator: "any of",
          value: allUserIds,
          type: "stringOptions",
        },
      ],
      searchFilter: Prisma.empty,
      orderBy: Prisma.empty,
    });

    // Create lookup map for O(1) access
    const userMap = new Map(projectUsers.map((u) => [u.id, u]));

    // Get author name if author is a project/org member
    let authorName: string | undefined = undefined;
    if (comment.authorUserId && userMap.has(comment.authorUserId)) {
      const author = userMap.get(comment.authorUserId)!;
      authorName = author.name ?? author.email ?? undefined;
    }

    // Build comment preview once (truncate + strip mention markdown)
    const commentPreview = (() => {
      const truncated =
        comment.content.length > 500
          ? comment.content.substring(0, 497) + "..."
          : comment.content;
      // Convert @[DisplayName](user:userId) to @DisplayName. Mirrors
      // MENTION_REGEX in web/src/features/comments/lib/mentionParser.ts so
      // display names containing square brackets or line breaks survive
      // both the parser and this preview stripper.
      return truncated.replace(
        /@\[([\s\S]{1,100}?)\]\(user:[a-z0-9_-]{1,30}\)/gi,
        "@$1",
      );
    })();

    // Batch-fetch notification preferences for all mentioned users (default: enabled)
    // If a preference exists and is disabled, skip
    // If user/project was deleted, the preference won't exist (cascade delete)
    // Preferences are a point-in-time snapshot for this job: opt-outs made while
    // the send loop is running are not observed. That window already exists
    // between comment creation and job processing (queue latency), and reading
    // per-recipient would reintroduce the N+1 this batch removes.
    const preferences = await prisma.notificationPreference.findMany({
      where: {
        projectId,
        channel: "EMAIL",
        type: "COMMENT_MENTION",
        userId: { in: mentionedUserIds },
      },
    });
    const disabledUserIds = new Set(
      preferences.filter((p) => !p.enabled).map((p) => p.userId),
    );

    // Process each mentioned user
    for (const userId of mentionedUserIds) {
      try {
        // Verify user has access to the project (from our single query above)
        if (!userMap.has(userId)) {
          logger.info(
            `User ${userId} is not a member of project ${projectId} or its organization. Skipping notification to prevent information leakage.`,
          );
          continue;
        }

        const mentionedUser = userMap.get(userId)!;

        if (!mentionedUser.email) {
          logger.warn(`User ${userId} has no email. Skipping notification.`);
          continue;
        }

        if (disabledUserIds.has(userId)) {
          logger.info(
            `User ${userId} has disabled email notifications for comment mentions in project ${projectId}. Skipping.`,
          );
          continue;
        }

        // Construct comment link using NEXTAUTH_URL (which includes basePath if configured)
        const baseUrl = env.NEXTAUTH_URL || "http://localhost:3000";

        // Construct URL based on object type
        const commentLink = await buildCommentLink({
          baseUrl,
          projectId,
          comment: {
            objectType: comment.objectType,
            objectId: comment.objectId,
          },
          commentId,
          userIdForLogging: userId,
        });
        if (!commentLink) {
          continue;
        }

        const settingsLink = `${baseUrl}/project/${encodeURIComponent(projectId)}/settings/notifications`;

        // Send email
        await sendCommentMentionEmail({
          env: {
            EMAIL_FROM_ADDRESS: env.EMAIL_FROM_ADDRESS,
            SMTP_CONNECTION_URL: env.SMTP_CONNECTION_URL,
          },
          mentionedUserName: mentionedUser.name || mentionedUser.email,
          mentionedUserEmail: mentionedUser.email,
          authorName,
          projectName: comment.project.name,
          commentPreview,
          commentLink,
          settingsLink,
        });

        logger.info(
          `Comment mention email sent successfully for comment ${commentId} to user ${userId}`,
        );
      } catch (error) {
        logger.error(
          `Failed to send comment mention notification to user ${userId}`,
          error,
        );
        // Continue processing other users even if one fails
      }
    }

    logger.info(
      `Completed processing comment mention notification for comment ${commentId}`,
    );
  } catch (error) {
    logger.error(
      `Failed to process comment mention notification for comment ${commentId}`,
      error,
    );
    throw error;
  }
}
