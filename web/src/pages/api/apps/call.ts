import { randomUUID } from "node:crypto";
import type { NextApiRequest, NextApiResponse } from "next";
import { TRPCError } from "@trpc/server";
import { getHTTPStatusCodeFromError } from "@trpc/server/http";
import { BaseError } from "@langfuse/shared";
import {
  getProductBaseUrl,
  getCurrentSpan,
  instrumentAsync,
  logger,
} from "@langfuse/shared/src/server";
import { getServerAuthSession } from "@/src/server/auth";
import { appCallInputSchema } from "@/src/features/apps/contracts";
import { callApp } from "@/src/features/apps/server/service";
import { isSameOriginAppRequest } from "@/src/features/apps/server/policy";

export const config = { api: { bodyParser: { sizeLimit: "8kb" } } };

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({
      error: { code: "METHOD_NOT_ALLOWED", message: "POST required" },
    });
  }
  if (
    !isSameOriginAppRequest(
      typeof req.headers.origin === "string" ? req.headers.origin : undefined,
      getProductBaseUrl().origin,
    ) ||
    !req.headers["content-type"]?.startsWith("application/json")
  ) {
    return res.status(403).json({
      error: {
        code: "FORBIDDEN",
        message: "Same-origin JSON request required",
      },
    });
  }
  const requestId = randomUUID();
  const requestSpan = getCurrentSpan();
  res.setHeader("X-App-Request-Id", requestId);
  try {
    const session = await getServerAuthSession({ req, res });
    if (!session?.user)
      throw new TRPCError({
        code: "UNAUTHORIZED",
        message: "Sign in required",
      });
    const parsed = appCallInputSchema.safeParse(req.body);
    if (!parsed.success)
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "Invalid app request",
      });
    const result = await instrumentAsync(
      { name: "apps.call" },
      async (span) => {
        span.setAttributes({
          "langfuse.request.origin": "app",
          "langfuse.app.request_id": requestId,
        });
        const call = await callApp(session, parsed.data, span);
        const attributes = {
          "langfuse.request.origin": "app",
          "langfuse.app.request_id": requestId,
          "langfuse.app.id": call.identity.appId,
          "langfuse.app.version": call.identity.version,
          "langfuse.app.placement_id": call.identity.placementId,
          "langfuse.project.id": call.identity.projectId,
          "langfuse.app.method": parsed.data.method,
          "langfuse.app.outcome": "success",
        };
        span.setAttributes(attributes);
        requestSpan?.setAttributes(attributes);
        logger.info("App read completed", {
          ...call.identity,
          requestId,
          method: parsed.data.method,
          outcome: "success",
        });
        return call.result;
      },
    );
    return res.status(200).json({ result, requestId });
  } catch (error) {
    const code =
      error instanceof TRPCError ? error.code : "INTERNAL_SERVER_ERROR";
    let status = 500;
    if (error instanceof TRPCError) status = getHTTPStatusCodeFromError(error);
    else if (error instanceof BaseError) status = error.httpCode;
    logger.warn("App read rejected", { requestId, outcome: "rejected", code });
    return res.status(status).json({
      error: {
        code,
        message:
          error instanceof TRPCError && status < 500
            ? error.message
            : "App request failed",
      },
      requestId,
    });
  }
}
