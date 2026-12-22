import type { NextApiRequest, NextApiResponse } from "next";
import { z } from "zod";

import { logger } from "@langfuse/shared/src/server";
import { AdminApiAuthService } from "@/src/ee/features/admin-api/server/adminApiAuth";
import { backfillChbProjectEvents } from "@/src/ee/features/billing/server/chb/chbProjectEvents";
import { env } from "@/src/env.mjs";

const BackfillBody = z.strictObject({
  organizationId: z.string().trim().min(1),
});

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method Not Allowed" });
  }
  if (
    !AdminApiAuthService.handleAdminAuth(req, res, {
      isAllowedOnLangfuseCloud: true,
    })
  ) {
    return;
  }
  if (!env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION) {
    return res.status(403).json({ error: "Only available on Langfuse Cloud" });
  }

  const body = BackfillBody.safeParse(req.body);
  if (!body.success) {
    return res
      .status(400)
      .json({ error: "Provide only a non-empty organizationId" });
  }

  const { organizationId } = body.data;
  logger.info("[CHB Project Events] Admin requested project backfill", {
    organizationId,
  });
  const result = await backfillChbProjectEvents({ orgId: organizationId });
  if (!("error" in result)) {
    return res.status(result.failed ? 502 : 200).json(result);
  }

  switch (result.error) {
    case "not_found":
      return res
        .status(404)
        .json({ error: "Organization not found in this region" });
    case "not_linked":
      return res
        .status(409)
        .json({ error: "Organization has no valid ClickHouse billing link" });
    case "billing_conflict":
      return res.status(409).json({
        error:
          "Organization has an active Stripe subscription or a scheduled migration",
      });
    case "backfill_failed":
      return res
        .status(500)
        .json({ error: "Failed to backfill ClickHouse billing projects" });
  }
}
