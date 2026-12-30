import { randomBytes } from "crypto";
import { fromTemporaryCredentials } from "@aws-sdk/credential-providers";

import { InvalidRequestError } from "../../../errors/InvalidRequestError";
import { createSessionCache } from "../../cache/createSessionCache";

type TemporaryCredentials = Awaited<
  ReturnType<ReturnType<typeof fromTemporaryCredentials>>
>;

// Role chaining caps sessions at one hour.
const SESSION_DURATION_SECONDS = 3600;

// A stalled STS call would otherwise hold the shared in-flight refresh forever.
const STS_CLIENT_CONFIG = {
  requestHandler: {
    connectionTimeout: 3_000,
    requestTimeout: 10_000,
    throwOnRequestTimeout: true,
  },
};

export function generateCustomerRoleExternalId() {
  return `lf-${randomBytes(16).toString("hex")}`;
}

const crossAccountRoleSessions = createSessionCache<TemporaryCredentials>();
const customerRoleSessions = createSessionCache<TemporaryCredentials>();

/**
 * Failure to assume Langfuse's own cross-account role, or none is configured. This is
 * a Langfuse infrastructure fault, not a problem with the customer's role, so
 * the AWS error (which names Langfuse's roles) is not attached.
 */
export class CrossAccountRoleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CrossAccountRoleError";
  }
}

function getCrossAccountRoleCredentials(crossAccountRoleArn: string) {
  return crossAccountRoleSessions(crossAccountRoleArn, "", () =>
    fromTemporaryCredentials({
      params: {
        RoleArn: crossAccountRoleArn,
        RoleSessionName: "langfuse-customer-role",
        DurationSeconds: SESSION_DURATION_SECONDS,
      },
      clientConfig: STS_CLIENT_CONFIG,
    })(),
  ).catch((error: unknown) => {
    const reason = error instanceof Error ? error.name : "UnknownError";
    throw new CrossAccountRoleError(
      `Langfuse could not assume its cross-account role (${reason})`,
    );
  });
}

// STS only accepts these characters in session names and source identities.
function sessionName(owner: string) {
  return `langfuse-${owner}`.replace(/[^\w+=,.@-]/g, "-").slice(0, 64);
}

function sessionTagValue(value: string) {
  return value.replace(/[^\w+=,.@:/-]/g, "-").slice(0, 256);
}

/**
 * AWS credentials provider for a role in the customer's account, assumed
 * through a Langfuse cross-account role (role chaining) with the integration's
 * external ID, session tags and an inline session policy that narrows what the
 * session may do. Every new session first checks that the role's trust policy
 * requires the external ID. Never falls back to the default credential chain.
 */
export function getCustomerRoleCredentialsProvider({
  crossAccountRoleArn,
  cacheKey,
  version,
  roleArn,
  externalId,
  projectId,
  orgId,
  sessionPolicy,
  refreshMarginMs,
  minRemainingMs,
}: {
  crossAccountRoleArn: string;
  cacheKey: string;
  version: string;
  roleArn: string;
  externalId: string;
  /** Absent for organization-level sessions, which carry only the org tag. */
  projectId?: string;
  orgId: string;
  sessionPolicy: string;
  refreshMarginMs?: number;
  minRemainingMs?: number;
}) {
  const sessionOwner = projectId ?? `org-${orgId}`;
  const params = (externalId: string) => ({
    RoleArn: roleArn,
    ExternalId: externalId,
    RoleSessionName: sessionName(sessionOwner),
    SourceIdentity: sessionName(sessionOwner),
    DurationSeconds: SESSION_DURATION_SECONDS,
    Policy: sessionPolicy,
    Tags: [
      ...(projectId
        ? [{ Key: "langfuse-project-id", Value: sessionTagValue(projectId) }]
        : []),
      { Key: "langfuse-org-id", Value: sessionTagValue(orgId) },
    ],
  });

  return () =>
    customerRoleSessions(
      cacheKey,
      version,
      async () => {
        await verifyRoleRequiresExternalId(
          crossAccountRoleArn,
          params(generateCustomerRoleExternalId()),
        );
        return fromTemporaryCredentials({
          masterCredentials: () =>
            getCrossAccountRoleCredentials(crossAccountRoleArn),
          params: params(externalId),
          clientConfig: STS_CLIENT_CONFIG,
        })().catch((error: unknown) => {
          throw toCustomerRoleAssumeError(error);
        });
      },
      { refreshMarginMs, minRemainingMs },
    );
}

export function isAccessDeniedError(error: unknown): error is Error {
  return (
    error instanceof Error &&
    (error.name === "AccessDenied" || error.name === "AccessDeniedException")
  );
}

// AWS names the policy type behind a denial. These policies sit on Langfuse's
// side of the role chain; a denial by the customer's trust policy names none.
const LANGFUSE_SIDE_DENIAL_REGEX =
  /identity-based policy|service control policy|permissions boundary/i;

/**
 * Maps a failure to assume the customer role to a `CrossAccountRoleError` when
 * Langfuse's cross-account role lacks the permission, so it is not reported
 * as a fault in the customer's role.
 */
export function toCustomerRoleAssumeError(error: unknown): unknown {
  if (
    isAccessDeniedError(error) &&
    LANGFUSE_SIDE_DENIAL_REGEX.test(error.message)
  ) {
    return new CrossAccountRoleError(
      "Langfuse's cross-account role is not allowed to assume customer roles (AccessDenied)",
    );
  }
  return error;
}

type AssumeRoleParams = Parameters<
  typeof fromTemporaryCredentials
>[0]["params"];

/**
 * Assumes the customer role with a random wrong external ID and otherwise the
 * same parameters as the real session, so a trust policy that only rejects on
 * other conditions (e.g. a missing session tag) is not mistaken for one that
 * requires the external ID. The trust policy must reject it; if AWS grants the
 * session, the role is open to any caller that can reach the Langfuse
 * cross-account role (confused deputy).
 */
async function verifyRoleRequiresExternalId(
  crossAccountRoleArn: string,
  params: AssumeRoleParams,
) {
  const crossAccountRoleCredentials =
    await getCrossAccountRoleCredentials(crossAccountRoleArn);

  try {
    await fromTemporaryCredentials({
      masterCredentials: crossAccountRoleCredentials,
      params,
      clientConfig: STS_CLIENT_CONFIG,
    })();
  } catch (error) {
    const mapped = toCustomerRoleAssumeError(error);
    if (mapped === error && isAccessDeniedError(error)) return;
    throw mapped;
  }

  throw new InvalidRequestError(
    "The role's trust policy does not require the external ID. Add the sts:ExternalId condition shown in the setup instructions.",
  );
}
