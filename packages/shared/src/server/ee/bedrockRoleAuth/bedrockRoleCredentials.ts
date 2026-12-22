import { SignatureV4 } from "@smithy/signature-v4";
import { createHash, createHmac, hkdfSync, type Hash, type Hmac } from "crypto";
import { prisma } from "../../../db";
import { getArnPartition } from "../../../domain/storage-role-auth";
import { decrypt } from "../../../encryption";
import { env } from "../../../env";
import { InvalidRequestError } from "../../../errors/InvalidRequestError";
import {
  BEDROCK_ROLE_PERMISSION_POLICY,
  GATEWAY_BEDROCK_GUARDRAIL_ROLE_PERMISSION_POLICY,
  GATEWAY_BEDROCK_MODEL_LIST_SESSION_POLICY,
} from "../../../interfaces/customLLMProviderConfigSchemas";
import {
  assertStorageRolePartition,
  getStorageRoleCredentialsProvider,
} from "../storageRoleAuth/storageRoleCredentials";

function getRegionPartition(region: string) {
  if (region.startsWith("us-gov-")) return "aws-us-gov";
  if (region.startsWith("cn-")) return "aws-cn";
  return "aws";
}

export function assertBedrockRolePartition(roleArn: string, region: string) {
  assertStorageRolePartition(roleArn);
  const rolePartition = getArnPartition(roleArn);
  const regionPartition = getRegionPartition(region);
  if (rolePartition !== regionPartition) {
    throw new InvalidRequestError(
      `The role partition (${rolePartition}) does not match the selected AWS region (${region})`,
    );
  }
}

// Gateway requests can run up to 10 minutes before an output guardrail runs,
// so sessions handed out at /resolve must keep at least 15 minutes remaining.
const GATEWAY_BEDROCK_ROLE_MIN_REMAINING_MS = 15 * 60 * 1000;
const GATEWAY_BEDROCK_ROLE_REFRESH_MARGIN_MS = 20 * 60 * 1000;

export type GatewayBedrockRoleScope = "invoke" | "discover" | "guardrail";

const GATEWAY_BEDROCK_SESSION_POLICIES: Record<
  GatewayBedrockRoleScope,
  string
> = {
  invoke: JSON.stringify(BEDROCK_ROLE_PERMISSION_POLICY),
  discover: JSON.stringify(GATEWAY_BEDROCK_MODEL_LIST_SESSION_POLICY),
  guardrail: JSON.stringify(GATEWAY_BEDROCK_GUARDRAIL_ROLE_PERMISSION_POLICY),
};

/** The project or organization that owns a Bedrock LLM connection. */
export type BedrockConnectionOwner =
  | { type: "project"; projectId: string }
  | { type: "organization"; organizationId: string };

/**
 * The external ID a Bedrock LLM connection with IAM role auth shows before it
 * is saved. The form sends a random nonce, so the ID stays the same across
 * requests, but only Langfuse can derive it and it is bound to the owner: no
 * client can make Langfuse send the external ID of another project's or
 * organization's connection. Callers must check the caller's access to the owner.
 */
export function deriveBedrockExternalId(params: {
  owner: BedrockConnectionOwner;
  nonce: string;
}) {
  if (!env.ENCRYPTION_KEY) {
    throw new Error("Missing environment variable: `ENCRYPTION_KEY`");
  }
  const key = Buffer.from(
    hkdfSync(
      "sha256",
      Buffer.from(env.ENCRYPTION_KEY, "hex"),
      Buffer.alloc(0),
      "langfuse-bedrock-iam-role-external-id",
      32,
    ),
  );
  const ownerId =
    params.owner.type === "project"
      ? `project:${params.owner.projectId}`
      : `organization:${params.owner.organizationId}`;
  const digest = createHmac("sha256", key)
    .update(`${ownerId}\0${params.nonce}`)
    .digest("hex");
  return `lf-${digest.slice(0, 32)}`;
}

/**
 * Credentials provider for a Bedrock LLM connection that uses IAM role auth.
 * Sessions are tagged with the project that runs the model, or only with the
 * organization when an organization connection is tested outside a project.
 * They are cached per caller, role and external ID, and refreshed shortly
 * before they expire.
 */
export function createBedrockRoleCredentialProvider(params: {
  caller: { projectId: string } | { organizationId: string };
  roleArn: string;
  /** Encrypted, from the connection row. */
  externalId: string;
}) {
  return async () => {
    const { caller } = params;
    let projectId: string | undefined;
    let orgId: string;
    if ("projectId" in caller) {
      const project = await prisma.project.findUnique({
        where: { id: caller.projectId },
        select: { orgId: true },
      });
      if (!project) {
        throw new Error("Bedrock IAM role auth: project not found.");
      }
      projectId = caller.projectId;
      orgId = project.orgId;
    } else {
      orgId = caller.organizationId;
    }
    const externalId = decrypt(params.externalId);
    return getStorageRoleCredentialsProvider({
      cacheKey: `bedrock:${projectId ?? `org:${orgId}`}:${params.roleArn}:${externalId}`,
      // A project moved to another organization gets new session tags.
      version: orgId,
      roleArn: params.roleArn,
      externalId,
      projectId,
      orgId,
      sessionPolicy: JSON.stringify(BEDROCK_ROLE_PERMISSION_POLICY),
    })();
  };
}

/**
 * Credentials provider for AI Gateway Bedrock connections and Bedrock guardrails.
 * Uses a longer minimum remaining lifetime than LLM connections so temporary
 * credentials handed out during `/resolve` outlive 10-minute generations plus
 * output guardrail checks, and isolates sessions by scope so discovery,
 * invocation, and guardrail inline policies never collide.
 */
export function createGatewayBedrockRoleCredentialProvider(params: {
  organizationId: string;
  roleArn: string;
  /** Encrypted, from the connection or guardrail row (or freshly derived). */
  externalId: string;
  scope: GatewayBedrockRoleScope;
}) {
  return async () => {
    const externalId = decrypt(params.externalId);
    return getStorageRoleCredentialsProvider({
      cacheKey: `bedrock:gateway:${params.scope}:org:${params.organizationId}:${params.roleArn}:${externalId}`,
      version: params.organizationId,
      roleArn: params.roleArn,
      externalId,
      orgId: params.organizationId,
      sessionPolicy: GATEWAY_BEDROCK_SESSION_POLICIES[params.scope],
      minRemainingMs: GATEWAY_BEDROCK_ROLE_MIN_REMAINING_MS,
      refreshMarginMs: GATEWAY_BEDROCK_ROLE_REFRESH_MARGIN_MS,
    })();
  };
}

type SigV4SourceData = string | ArrayBuffer | ArrayBufferView;

function toCryptoBytes(data: SigV4SourceData) {
  if (typeof data === "string") return Buffer.from(data, "utf8");
  if (ArrayBuffer.isView(data)) {
    return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  }
  return Buffer.from(data);
}

/**
 * Node `crypto` SHA-256 / HMAC-SHA256 adapter for `@smithy/signature-v4`, so
 * SigV4 hashing runs inside OpenSSL (including the FIPS provider when active).
 */
class NodeSha256 {
  private readonly hash: Hash | Hmac;

  constructor(secret?: SigV4SourceData) {
    this.hash =
      secret !== undefined
        ? createHmac("sha256", toCryptoBytes(secret))
        : createHash("sha256");
  }

  update(data: SigV4SourceData) {
    this.hash.update(toCryptoBytes(data));
  }

  async digest() {
    return new Uint8Array(this.hash.digest());
  }
}

/** Signs a Bedrock HTTP request with AWS SigV4 using temporary STS credentials. */
export async function signGatewayBedrockRequest(params: {
  method: "GET" | "POST";
  url: URL;
  region: string;
  headers?: Record<string, string>;
  body?: string;
  credentials: {
    accessKeyId: string;
    secretAccessKey: string;
    sessionToken?: string;
  };
}): Promise<Record<string, string>> {
  const query: Record<string, string | string[]> = {};
  for (const [key, value] of params.url.searchParams.entries()) {
    const existing = query[key];
    if (existing === undefined) {
      query[key] = value;
    } else if (Array.isArray(existing)) {
      existing.push(value);
    } else {
      query[key] = [existing, value];
    }
  }
  const signed = await new SignatureV4({
    credentials: params.credentials,
    region: params.region,
    service: "bedrock",
    sha256: NodeSha256,
  }).sign({
    method: params.method,
    protocol: params.url.protocol,
    hostname: params.url.hostname,
    ...(params.url.port ? { port: Number(params.url.port) } : {}),
    path: params.url.pathname,
    ...(Object.keys(query).length > 0 ? { query } : {}),
    headers: {
      host: params.url.host,
      ...params.headers,
    },
    ...(params.body !== undefined ? { body: params.body } : {}),
  });
  return signed.headers;
}
