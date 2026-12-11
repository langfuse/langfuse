import type { NextApiRequest, NextApiResponse } from "next";
import type { Action } from "@langfuse/shared/rbac";

import { type BaseError, hasEntitlementBasedOnPlan } from "@langfuse/shared";
import { type ApiAccessScope } from "@langfuse/shared/src/server";
import { type ServiceContext } from "@/src/features/context/service";
import { RateLimitService } from "./RateLimitService";
import { enforceAuth } from "./enforceAuth";
import {
  createStructuredPublicApiAuthError,
  type PublicApiErrorContract,
  sendStructuredPublicApiErrorResponse,
  structuredPublicApiErrorContract,
} from "./structuredPublicApiErrorContract";
import { writeOrgError, writeProjectError } from "./writeError";

const PLAN_NOT_ENTITLED_MESSAGE =
  "This feature is not available on your current plan.";

/** projectErrorContract writes auth errors in the project envelope */
export const projectErrorContract = "project";

/** authenticateOrganizationApiRequest authorizes an org API key for an action, or writes the error and returns null */
export async function authenticateOrganizationApiRequest(
  req: NextApiRequest,
  res: NextApiResponse,
  action: Action,
  options?: { errorContract?: OrganizationApiErrorContract },
): Promise<AuthenticatedOrganizationApiRequest | null> {
  const contract = options?.errorContract;

  const auth = await enforceAuth({
    req,
    action,
  });
  if (!auth.success) {
    writeAuthError(res, auth.error, contract);
    return null;
  }

  if (
    !hasEntitlementBasedOnPlan({
      plan: auth.scope.plan,
      entitlement: "admin-api",
    })
  ) {
    writePlanNotEntitledError(res, contract);
    return null;
  }

  const rateLimit = await RateLimitService.getInstance().rateLimitRequest(
    auth.scope,
    "public-api",
  );
  if (rateLimit?.isRateLimited()) {
    rateLimit.sendRestResponseIfLimited(res);
    return null;
  }

  return { scope: auth.scope, ctx: auth.ctx };
}

/** writeAuthError writes an auth error in the contract's envelope */
function writeAuthError(
  res: NextApiResponse,
  error: BaseError,
  contract: OrganizationApiErrorContract | undefined,
): void {
  if (contract === structuredPublicApiErrorContract) {
    return writeStructuredError(res, error.httpCode, error.message);
  }
  if (contract === projectErrorContract) return writeProjectError(res, error);
  return writeOrgError(res, error);
}

/** writePlanNotEntitledError writes the missing admin-api entitlement as a 403 */
function writePlanNotEntitledError(
  res: NextApiResponse,
  contract: OrganizationApiErrorContract | undefined,
): void {
  if (contract === structuredPublicApiErrorContract) {
    return writeStructuredError(res, 403, PLAN_NOT_ENTITLED_MESSAGE);
  }
  res.status(403).json({ error: PLAN_NOT_ENTITLED_MESSAGE });
}

/** writeStructuredError writes an error in the unstable API's envelope */
function writeStructuredError(
  res: NextApiResponse,
  statusCode: number,
  message: string,
): void {
  sendStructuredPublicApiErrorResponse(
    res,
    createStructuredPublicApiAuthError({ statusCode, message }),
  );
}

/** OrganizationApiErrorContract is the envelope auth errors are written in */
type OrganizationApiErrorContract =
  | PublicApiErrorContract
  | typeof projectErrorContract;

/** AuthenticatedOrganizationApiRequest is the authorized scope and its context */
type AuthenticatedOrganizationApiRequest = {
  scope: ApiAccessScope;
  ctx: ServiceContext;
};
