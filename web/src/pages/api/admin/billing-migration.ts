import { type NextApiRequest, type NextApiResponse } from "next";
import { z } from "zod";

import { chbPlanCodes } from "@langfuse/shared";
import { logger, traceException } from "@langfuse/shared/src/server";

import { AdminApiAuthService } from "@/src/ee/features/admin-api/server/adminApiAuth";
import {
  preflightBillingMigration,
  scheduleBillingMigration,
} from "@/src/ee/features/billing/server/migration/billingMigration";
import { stripeClient } from "@/src/ee/features/billing/utils/stripe";

const BillingMigrationBody = z.discriminatedUnion("action", [
  z.object({ action: z.literal("preflight"), orgId: z.string().min(1) }),
  z.object({
    action: z.literal("schedule"),
    orgId: z.string().min(1),
    // What `/migrate` was called with, and the CHB organization it returned
    chbOrganizationId: z.uuid(),
    planCode: z.enum(chbPlanCodes),
    startDate: z.iso.datetime({ offset: true }),
  }),
]);

/**
 * Moves one Stripe-billed org to ClickHouse billing: `preflight` before CHB's
 * `/migrate` call, `schedule` after it. Runs in the region that owns the org;
 * see billingMigration.ts for the steps.
 */
export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  try {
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

    if (!stripeClient) {
      res.status(400).json({
        error: "Billing migration is only available on Langfuse Cloud",
      });
      return;
    }

    const body = BillingMigrationBody.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: body.error });
      return;
    }

    const result =
      body.data.action === "preflight"
        ? await preflightBillingMigration(body.data.orgId)
        : await scheduleBillingMigration(body.data);

    if (!result) {
      res.status(404).json({
        error: `Organization ${body.data.orgId} not found in this region`,
      });
      return;
    }

    if ("scheduled" in result) {
      res.status(result.scheduled ? 200 : 409).json(result);
      return;
    }
    res.status(200).json({ ...result, eligible: result.problems.length === 0 });
  } catch (e) {
    logger.error("Failed to process billing migration request", e);
    traceException(e);
    res
      .status(500)
      .json({ error: e instanceof Error ? e.message : "Unknown error" });
  }
}
