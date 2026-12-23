import { type IncomingHttpHeaders } from "http";

import {
  type ForbiddenError,
  type InternalServerError,
  type ServiceUnavailableError,
  type UnauthorizedError,
} from "@langfuse/shared";

import { env } from "@/src/env.mjs";
import { ContextResolver } from "@/src/features/auth/policy/contextResolver";
import {
  parseAuthorizationHeader,
  type Credential,
} from "@/src/features/apiKey/helpers/parseAuthorizationHeader";
import { AuthenticatorCache } from "@/src/features/apiKey/authenticatorCache";
import { Verifier, invalidCredentials } from "@/src/features/apiKey/verifier";
import { isOAuthAccessToken } from "@/src/features/oauth/server/utils";
import { authenticateOAuthAccessToken } from "@/src/features/oauth/server/accessTokens";
import {
  forbiddenError,
  unauthorizedError,
  type AuthorizationContext,
  type ErrorResult,
  type Principal,
  type Success,
} from "@/src/features/auth/policy/types";

/** Authenticator resolves a request's credential into an `AuthorizationContext`: cache → verify → resolve → enforce route settings. */
/** @internal */
export class Authenticator {
  constructor(
    private readonly authn: Verifier = new Verifier(),
    private readonly authz: ContextResolver = new ContextResolver(),
    private readonly cache: AuthenticatorCache = new AuthenticatorCache(),
  ) {}

  /** authenticate resolves credentials and enforces route settings on cache hits and misses. */
  async authenticate(params: ApiKeyAuthParams): Promise<ApiKeyAuthResults> {
    const credential = parseAuthorizationHeader(params.headers.authorization);
    if (credential.kind === "malformed") {
      return unauthorizedError(invalidCredentials);
    }
    // Uncached, so revoking a grant or changing the user's role applies on the next request.
    if (
      params.oauthResource &&
      credential.kind === "bearer" &&
      isOAuthAccessToken(credential.token)
    ) {
      return authenticateOAuthAccessToken(
        credential.token,
        params.oauthResource,
      );
    }

    let authResult: ApiKeyAuthResults | null = await this.cache.get(credential);
    if (!authResult) {
      authResult = await this.verifyAndResolve(credential);
    }

    if (authResult.success) {
      const denied = enforceRouteSettings(authResult.context.principal, params);
      if (denied) {
        return denied;
      }
    }

    return authResult;
  }

  /** verifyAndResolve resolves and caches verified credentials. */
  private async verifyAndResolve(
    credential: Credential,
  ): Promise<ApiKeyAuthResults> {
    const verified = await this.authn.verify(credential);
    if (!verified.success) {
      await this.cache.set(credential, verified);
      return verified;
    }
    const resolved = await this.authz.resolve(verified);
    const expiresAt = "apiKey" in verified ? verified.apiKey.expiresAt : null;
    // Revocation requires the persisted fast hash.
    if (
      verified.authorization !== "privateKey" ||
      verified.apiKey.fastHashedSecretKey
    ) {
      await this.cache.set(credential, resolved, expiresAt);
    }
    return resolved;
  }
}

/** authenticator is the Authenticator on its default prisma/redis collaborators. */
export const authenticator = new Authenticator();

/** enforceRouteSettings rejects key kinds a route does not opt into — in-app-agent and admin — reading the resolved principal so it reruns on every cache path. */
function enforceRouteSettings(
  principal: Principal,
  params: ApiKeyAuthParams,
): ErrorResult<UnauthorizedError | ForbiddenError> | null {
  if (principal.kind === "admin") {
    if (!params.isAdminApiKeyAuthAllowed) {
      return unauthorizedError("Admin API key auth is not allowed here");
    }
    if (env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION) {
      return forbiddenError(
        "Admin API key auth is not available on Langfuse Cloud",
      );
    }
  }
  if (
    principal.kind === "apiKey" &&
    principal.isInAppAgentKey &&
    !params.allowInAppAgentKey
  ) {
    return unauthorizedError(
      "Access denied - in-app agent keys are not allowed for this endpoint",
    );
  }
  return null;
}

/** ApiKeyAuthParams is the request headers plus the route's key-kind opt-ins. */
type ApiKeyAuthParams = {
  headers: IncomingHttpHeaders;
  allowInAppAgentKey?: boolean;
  isAdminApiKeyAuthAllowed?: boolean;
  /** The API OAuth access tokens must be issued for; without one they are refused. */
  oauthResource?: string;
};

/** ApiKeyAuthResults is the pipeline's outcome: the resolved context, or a typed failure. */
export type ApiKeyAuthResults =
  | Authenticated
  | ErrorResult<
      | UnauthorizedError
      | ForbiddenError
      | InternalServerError
      | ServiceUnavailableError
    >;

/** Authenticated is the pipeline's success outcome: the resolved authorization context. */
export type Authenticated = Success & { context: AuthorizationContext };
