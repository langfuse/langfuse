import { type NextApiRequest, type NextApiResponse } from "next";
import { pipeline } from "node:stream/promises";

import { env } from "@/src/env.mjs";
import { getMediaStorageServiceClient } from "@/src/features/media/server/getMediaStorageClient";
import {
  getMediaProxyResponseHeaders,
  isMediaDownloadProxyEnabled,
} from "@/src/features/media/server/mediaDownloadProxy";
import { getServerAuthSession } from "@/src/server/auth";
import { prisma } from "@langfuse/shared/src/db";
import { logger } from "@langfuse/shared/src/server";

export const config = {
  api: {
    // Media objects can be larger than the default 4MB response limit.
    responseLimit: false,
  },
};

/**
 * GET /api/project/:projectId/media/:mediaId
 *
 * Streams a media object from storage through the web server. Only active when
 * LANGFUSE_S3_MEDIA_DOWNLOAD_PROXY_ENABLED=true, in which case the media tRPC
 * router returns this path instead of a presigned URL. Access requires a
 * session that is a member of the project, like `protectedProjectProcedure`.
 */
export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  if (!isMediaDownloadProxyEnabled()) {
    return res.status(404).json({ message: "Not found" });
  }

  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ message: "Method not allowed" });
  }

  const session = await getServerAuthSession({ req, res });
  if (!session?.user) {
    return res.status(401).json({ message: "Unauthorized" });
  }

  const { projectId, mediaId } = req.query;
  if (
    typeof projectId !== "string" ||
    projectId.length === 0 ||
    typeof mediaId !== "string" ||
    mediaId.length === 0
  ) {
    return res.status(400).json({ message: "Invalid request" });
  }

  const isMember = session.user.organizations
    .flatMap((org) => org.projects)
    .some((project) => project.id === projectId);
  if (!isMember) {
    return res
      .status(403)
      .json({ message: "User is not a member of this project" });
  }

  const media = await prisma.media.findUnique({
    where: { projectId_id: { projectId, id: mediaId } },
  });
  if (
    !media ||
    !(media.uploadHttpStatus === 200 || media.uploadHttpStatus === 201)
  ) {
    return res.status(404).json({ message: "Media asset not found" });
  }

  let stream;
  try {
    stream = await getMediaStorageServiceClient(
      media.bucketName,
    ).downloadStream(media.bucketPath);
  } catch (error) {
    logger.error("Failed to read media object from storage", {
      projectId,
      mediaId,
      error: error instanceof Error ? error.message : String(error),
    });
    return res.status(500).json({ message: "Failed to download media" });
  }

  for (const [name, value] of Object.entries(
    getMediaProxyResponseHeaders({
      contentType: media.contentType,
      bucketPath: media.bucketPath,
    }),
  )) {
    res.setHeader(name, value);
  }
  res.setHeader("Content-Length", String(media.contentLength));
  res.setHeader(
    "Cache-Control",
    `private, max-age=${env.LANGFUSE_S3_MEDIA_DOWNLOAD_URL_EXPIRY_SECONDS}`,
  );
  res.status(200);

  try {
    // pipeline destroys the response on a mid-stream failure, so the client
    // sees an aborted download rather than a truncated 200.
    await pipeline(stream, res);
  } catch (error) {
    // The browser cancelled the request, e.g. a video preload.
    if (
      (error as NodeJS.ErrnoException)?.code === "ERR_STREAM_PREMATURE_CLOSE"
    ) {
      return;
    }
    logger.error("Failed to stream media object", {
      projectId,
      mediaId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}
