import { type NextApiRequest, type NextApiResponse } from "next";
import { z } from "zod";

import { logger, traceException } from "@langfuse/shared/src/server";

import { AdminApiAuthService } from "@/src/ee/features/admin-api/server/adminApiAuth";
import { getChbApiClient } from "@/src/ee/features/billing/server/chb/chbApiClient";
import {
  BillingMigrationIncompleteError,
  preflightBillingMigration,
  scheduleBillingMigration,
} from "@/src/ee/features/billing/server/migration/billingMigration";
import { stripeClient } from "@/src/ee/features/billing/utils/stripe";

const BillingMigrationBody = z.object({
  action: z.enum(["preflight", "schedule"]),
  orgId: z.string().min(1),
});

/**
 * Moves one Stripe-billed org to ClickHouse billing: `preflight` is the dry
 * run, `schedule` calls CHB's `/migrate` and sets the Stripe subscription to
 * end at the start. Runs in the region that owns the org; see
 * billingMigration.ts for the steps. When a step after `/migrate` fails, the
 * 500 names the CHB organization and the `startDate` to repeat schedule
 * before.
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

    if (body.data.action === "schedule" && !getChbApiClient()) {
      res.status(400).json({
        error: "Scheduling needs the ClickHouse billing API configured",
      });
      return;
    }

    const result =
      body.data.action === "preflight"
        ? await preflightBillingMigration(body.data.orgId)
        : await scheduleBillingMigration(body.data.orgId);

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
    if (e instanceof BillingMigrationIncompleteError) {
      res.status(500).json({
        error: e.message,
        chbOrganizationId: e.chbOrganizationId,
        startDate: e.startDate,
      });
      return;
    }
    res
      .status(500)
      .json({ error: e instanceof Error ? e.message : "Unknown error" });
  }
}
