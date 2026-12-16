import type { NextApiRequest, NextApiResponse } from "next";
import getRawBody from "raw-body";
import {
  BaseError,
  InvalidRequestError,
  parsePreservingPrecision,
} from "@langfuse/shared";
import { withMiddlewares } from "@/src/features/public-api/server/withMiddlewares";
import { createAuthedProjectAPIRoute } from "@/src/features/public-api/server/createAuthedProjectAPIRoute";
import {
  GetDatasetItemsV1Query,
  GetDatasetItemsV1Response,
  PostDatasetItemsV1Body,
  PostDatasetItemsV1Response,
} from "@/src/features/public-api/types/datasets";
import {
  createDatasetItemForApi,
  listDatasetItemsForApi,
} from "@/src/features/datasets/server/publicDatasetService";

export const config = {
  api: {
    bodyParser: false,
  },
};

const MAX_BODY_SIZE = "4.5mb";

/**
 * Reads and parses the JSON body while preserving integers beyond
 * Number.MAX_SAFE_INTEGER as strings (see parsePreservingPrecision).
 * Next's default bodyParser calls JSON.parse before handlers run, which
 * silently rounds large integers.
 */
export async function parseDatasetItemsBody(
  req: NextApiRequest,
  res?: NextApiResponse,
): Promise<unknown> {
  let raw: string;
  if (typeof req.body === "string") {
    raw = req.body;
  } else {
    try {
      raw = await getRawBody(req, {
        length: req.headers["content-length"],
        limit: MAX_BODY_SIZE,
        encoding: "utf8",
      });
    } catch (error) {
      const err = error as {
        status?: number;
        statusCode?: number;
        type?: string;
      };
      if (
        err.status === 413 ||
        err.statusCode === 413 ||
        err.type === "entity.too.large"
      ) {
        // raw-body pauses and unpipes on overflow; drain remaining bytes and
        // close the connection so keep-alive clients do not stall.
        req.resume();
        res?.setHeader("Connection", "close");
        throw new BaseError(
          "PayloadTooLargeError",
          413,
          `Request body exceeds the ${MAX_BODY_SIZE} limit`,
          true,
        );
      }
      throw new InvalidRequestError("Invalid request body");
    }
  }

  if (raw.trim() === "") {
    return undefined;
  }

  try {
    return parsePreservingPrecision(raw);
  } catch {
    throw new InvalidRequestError("Invalid JSON");
  }
}

export default withMiddlewares({
  POST: createAuthedProjectAPIRoute({
    name: "Create Dataset Item",
    action: "datasets:CUD",
    bodySchema: PostDatasetItemsV1Body,
    parseBody: parseDatasetItemsBody,
    responseSchema: PostDatasetItemsV1Response,
    rateLimitResource: "datasets",
    fn: async ({ body, auth }) =>
      await createDatasetItemForApi({
        input: body,
        projectId: auth.scope.projectId,
        auditScope: auth.scope,
      }),
  }),
  GET: createAuthedProjectAPIRoute({
    name: "Get Dataset Items",
    action: "datasets:read",
    querySchema: GetDatasetItemsV1Query,
    responseSchema: GetDatasetItemsV1Response,
    rateLimitResource: "datasets",
    fn: async ({ query, auth }) =>
      await listDatasetItemsForApi({
        ...query,
        projectId: auth.scope.projectId,
      }),
  }),
});
