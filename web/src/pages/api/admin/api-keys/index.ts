import { type NextApiRequest, type NextApiResponse } from "next";
import { z } from "zod";
import { prisma } from "@langfuse/shared/src/db";
import {
  invalidateAllCachedApiKeys,
  invalidateCachedApiKeys,
  logger,
  redis,
} from "@langfuse/shared/src/server";
import {
  deleteApiKeys,
  setApiKeysDisabled,
} from "@/src/features/apiKey/apiKeyService";
import { withPrisma } from "@/src/features/context/withPrisma";
import { withTransaction } from "@/src/features/context/withTransaction";
import { adminContext } from "@/src/features/auth/policy/contextResolver";
import { AdminApiAuthService } from "@/src/ee/features/admin-api/server/adminApiAuth";
/* 
This API route is used by Langfuse Cloud to delete API keys for a project.
We will work on admin APIs in the future. See the discussion here: https://github.com/orgs/langfuse/discussions/3243
*/

const DeleteApiKeySchema = z.object({
  action: z.literal("delete"),
  projectIds: z.array(z.string()),
});

const InvalidateApiKeySchema = z.object({
  action: z.literal("invalidate"),
  projectIds: z.array(z.string()),
});

const InvalidateAllApiKeysSchema = z.object({
  action: z.literal("invalidate-all"),
});

const maxBulkApiKeyBatchSize = 1000;

const SetDisabledTargetSchema = z.union([
  z.object({
    apiKeyIds: z.array(z.string().min(1)).min(1).max(maxBulkApiKeyBatchSize),
  }),
  z.object({
    publicKeys: z.array(z.string().min(1)).min(1).max(maxBulkApiKeyBatchSize),
  }),
]);

const DisableApiKeySchema = z
  .object({
    action: z.literal("disable"),
  })
  .and(SetDisabledTargetSchema);

const EnableApiKeySchema = z
  .object({
    action: z.literal("enable"),
  })
  .and(SetDisabledTargetSchema);

const ApiKeyAction = z.union([
  DeleteApiKeySchema,
  InvalidateApiKeySchema,
  InvalidateAllApiKeysSchema,
  DisableApiKeySchema,
  EnableApiKeySchema,
]);

/** deleteProjectApiKeysTimeoutMs bounds the transaction that deletes and audits every key of the requested projects */
const deleteProjectApiKeysTimeoutMs = 30_000;

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  try {
    // allow only POST requests
    if (req.method !== "POST") {
      res.status(405).json({ error: "Method Not Allowed" });
      return;
    }

    if (
      !AdminApiAuthService.handleAdminAuth(req, res, {
        isAllowedOnLangfuseCloud: true,
      })
    ) {
      return;
    }

    const body = ApiKeyAction.safeParse(req.body);

    if (!body.success) {
      res.status(400).json({ error: body.error });
      return;
    }

    if (body.data.action === "delete") {
      logger.info(
        `trying to remove API keys for projects ${body.data.projectIds.join(", ")}`,
      );

      const { projectIds } = body.data;
      await withTransaction(
        withPrisma(adminContext()),
        (txCtx) => deleteApiKeys(txCtx, { projectIds }),
        { timeout: deleteProjectApiKeysTimeoutMs },
      );

      logger.info(
        `Removed API keys for projects ${body.data.projectIds.join(", ")}`,
      );

      return res.status(200).json({ message: "API keys deleted" });
    } else if (body.data.action === "invalidate") {
      // delete the API keys in the database first
      const apiKeysToBeInvalidated = await prisma.apiKey.findMany({
        where: {
          projectId: {
            in: body.data.projectIds,
          },
          scope: "PROJECT",
        },
      });

      // then delete from the cache
      await invalidateCachedApiKeys(apiKeysToBeInvalidated);

      logger.info(
        `Invalidated API keys for projects ${body.data.projectIds.join(", ")}`,
      );
      return res.status(200).json({ message: "API keys invalidated" });
    } else if (body.data.action === "invalidate-all") {
      const invalidatedCount = await invalidateAllCachedApiKeys(redis);

      logger.info(`Invalidated all cached API keys (${invalidatedCount})`);
      return res.status(200).json({
        message: "All cached API keys invalidated",
        invalidatedCount,
      });
    } else if (
      body.data.action === "disable" ||
      body.data.action === "enable"
    ) {
      const disabled = body.data.action === "disable";
      const target =
        "apiKeyIds" in body.data
          ? { ids: body.data.apiKeyIds }
          : { publicKeys: body.data.publicKeys };

      const updatedKeys = await withTransaction(
        withPrisma(adminContext()),
        (txCtx) =>
          setApiKeysDisabled(txCtx, {
            disabled,
            ...target,
          }),
        { timeout: deleteProjectApiKeysTimeoutMs },
      );

      logger.info(
        `${disabled ? "Disabled" : "Enabled"} ${updatedKeys.length} API key(s)`,
      );
      return res.status(200).json({
        message: disabled ? "API keys disabled" : "API keys enabled",
        updatedCount: updatedKeys.length,
      });
    }

    // return not implemented error
    res.status(404).json({ error: "Action does not exist" });
  } catch (e) {
    logger.error("failed to remove API keys", e);
    res.status(500).json({ error: e });
  }
}
