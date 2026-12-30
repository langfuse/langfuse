import { type z } from "zod";

import {
  ForbiddenError,
  InternalServerError,
  InvalidRequestError,
  LangfuseNotFoundError,
  ServiceUnavailableError,
  UnauthorizedError,
  type ApiKeyScope,
  type CloudConfigRateLimit,
  type Plan,
} from "@langfuse/shared";

import { type User } from "@langfuse/shared/src/db";

import { type Policy } from "@/src/features/rbac/types";

/** PrincipalOrganization is an org the principal is bound to */
export type PrincipalOrganization = {
  orgId: string;
  organizationCreatedAt: string;
  plan: Plan;
  rateLimitOverrides: z.infer<typeof CloudConfigRateLimit>;
  projectIds: string[];
  isIngestionSuspended: boolean;
  accessAuditLogEnabled: boolean;
  supportAccess: boolean;
};

/** Principal is an authorized admin, user, ephemeral credential, or api key, discriminated on kind. */
export type Principal =
  | { kind: "admin"; userId: string | null }
  | {
      kind: "user";
      user: Pick<User, "id" | "name" | "email">;
      organizations: PrincipalOrganization[];
    }
  | {
      /** A short-lived credential acting for a user, such as an OAuth access token. */
      kind: "ephemeral";
      userId: string;
      organizations: PrincipalOrganization[];
      /** The OAuth grant an access token was issued under, which binds the credential to the grant's organization. */
      oauthGrant?: OAuthGrantBinding;
    }
  | {
      kind: "apiKey";
      apiKeyId: string;
      /** The key id audit records name this caller by, when it differs: a Halo automation run is recorded as its automation, not its temporary key. */
      auditApiKeyId?: string;
      userId: string | null;
      isInAppAgentKey: boolean;
      publicKey: string;
      scope: ApiKeyScope;
      presentation: "publicKey" | "privateKey";
      organizations: PrincipalOrganization[];
      boundResource: BoundResource;
    };

/** OAuthGrantBinding is the grant, application and organization an OAuth access token acts under. */
export type OAuthGrantBinding = {
  grantId: string;
  clientId: string;
  orgId: string;
};

/** OrgResource identifies an org node. */
type OrgResource = { orgId: string };

/** BoundResource is what a credential is bound to: its organization, narrowed to one project when the credential is project-scoped. */
export type BoundResource = OrgResource & { projectId?: string };

/** AuthorizationContext is the PIP output and PDP input for one principal, carrying one policy set per principal it acts as. */
export type AuthorizationContext = {
  principal: Principal;
  policies: Policy[][];
};

/** Success is a successful outcome, disjoint from ErrorResult on `success`. */
export type Success = { success: true; error?: never };

/** ErrorResult is a failed outcome carrying the typed error. */
export type ErrorResult<E> = { success: false; error: E };

/** Decision is a PDP outcome: a boolean success, or a typed 403. */
export type Decision = Success | ErrorResult<ForbiddenError>;

/** unauthorizedError is a 401 ErrorResult carrying an optional message. */
export const unauthorizedError = (
  message?: string,
): ErrorResult<UnauthorizedError> => ({
  success: false,
  error: new UnauthorizedError(message),
});

/** invalidRequestError is a 400 ErrorResult carrying an optional message. */
export const invalidRequestError = (
  message?: string,
): ErrorResult<InvalidRequestError> => ({
  success: false,
  error: new InvalidRequestError(message),
});

/** forbiddenError is a 403 ErrorResult carrying an optional message. */
export const forbiddenError = (
  message?: string,
): ErrorResult<ForbiddenError> => ({
  success: false,
  error: new ForbiddenError(message),
});

/** notFoundError is a 404 ErrorResult carrying an optional message. */
export const notFoundError = (
  message?: string,
): ErrorResult<LangfuseNotFoundError> => ({
  success: false,
  error: new LangfuseNotFoundError(message),
});

/** internalServerError is a 500 ErrorResult carrying an optional message. */
export const internalServerError = (
  message?: string,
): ErrorResult<InternalServerError> => ({
  success: false,
  error: new InternalServerError(message),
});

/** serviceUnavailableError is a 503 ErrorResult carrying an optional message. */
export const serviceUnavailableError = (
  message?: string,
): ErrorResult<ServiceUnavailableError> => ({
  success: false,
  error: new ServiceUnavailableError(message),
});
