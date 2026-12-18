import { env } from "@/src/env.mjs";
import { createMediaUploadUrlsBatch } from "@/src/features/media/server/mediaService";
import {
  GetMediaUploadUrlsBatchBodySchema,
  GetMediaUploadUrlsBatchResponseSchema,
} from "@/src/features/media/validation";
import { createAuthedProjectAPIRoute } from "@/src/features/public-api/server/createAuthedProjectAPIRoute";
import { withMiddlewares } from "@/src/features/public-api/server/withMiddlewares";
import { ForbiddenError, InvalidRequestError } from "@langfuse/shared";
import { instrumentAsync } from "@langfuse/shared/src/server";

export default withMiddlewares({
  POST: createAuthedProjectAPIRoute({
    name: "Get Media Upload URLs Batch",
    action: "media:create",
    bodySchema: GetMediaUploadUrlsBatchBodySchema,
    responseSchema: GetMediaUploadUrlsBatchResponseSchema,
    successStatusCode: 201,
    rateLimitResource: "media-upload",
    fn: async ({ body: { items }, auth }) => {
      if (auth.scope.isIngestionSuspended) {
        throw new ForbiddenError(
          "Ingestion suspended: Usage threshold exceeded. Please upgrade your plan.",
        );
      }
      if (auth.scope.accessLevel !== "project") throw new ForbiddenError();
      const { projectId } = auth.scope;
      const maxLength = env.LANGFUSE_S3_MEDIA_MAX_CONTENT_LENGTH;
      if (items.some((item) => item.contentLength > maxLength)) {
        throw new InvalidRequestError(
          `File size must not exceed ${maxLength} bytes`,
        );
      }
      return instrumentAsync(
        { name: "media-create-upload-urls-batch" },
        async (span) => {
          span.setAttribute("projectId", projectId);
          span.setAttribute("batchSize", items.length);
          span.setAttribute(
            "uniqueMediaCount",
            new Set(items.map((item) => item.sha256Hash)).size,
          );
          const result = await createMediaUploadUrlsBatch({ projectId, items });
          span.setAttribute(
            "signedUrlCount",
            result.results.filter((item) => item.uploadUrl != null).length,
          );
          return result;
        },
      );
    },
  }),
});
