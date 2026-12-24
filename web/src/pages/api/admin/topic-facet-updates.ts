import type { NextApiRequest, NextApiResponse } from "next";
import { z } from "zod";

import { logger } from "@langfuse/shared/src/server";
import { BUILT_IN_TOPIC_FACETS } from "@langfuse/shared/topics";
import { AdminApiAuthService } from "@/src/ee/features/admin-api/server/adminApiAuth";
import { env } from "@/src/env.mjs";
import { rollOutTopicFacetUpdates } from "@/src/features/topics/server/facetUpdateRollout";

const RolloutBody = z.strictObject({
  dryRun: z.boolean().default(true),
  /** Projects per call; they are updated one after another within the request. */
  limit: z.number().int().min(1).max(500).default(50),
  projectId: z.string().trim().min(1).optional(),
  skipProjectIds: z.array(z.string().trim().min(1)).max(1000).default([]),
  /** Case-insensitive; an unknown name is rejected instead of matching nothing. */
  facetName: z
    .string()
    .trim()
    .toLowerCase()
    .pipe(z.enum(BUILT_IN_TOPIC_FACETS.map(({ name }) => name.toLowerCase())))
    .optional(),
});

/** Applies pending built-in Topics facet updates to this region's projects, without a backfill. */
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

  const body = RolloutBody.safeParse(req.body);
  if (!body.success) {
    return res.status(400).json({ error: body.error.issues });
  }

  const result = await rollOutTopicFacetUpdates(body.data);
  logger.info("[Topics] Facet update rollout", { ...body.data, ...result });
  return res.status(200).json(result);
}
