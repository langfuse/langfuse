import { TRPCError } from "@trpc/server";
import { z } from "zod";

import {
  fetchWithSecureRedirects,
  validateWebhookURL,
} from "@langfuse/shared/src/server";
import { env } from "@langfuse/shared/src/env";
import { type SsoProviderSchema } from "@/src/ee/features/multi-tenant-sso/types";
import {
  getDiscoveryUrl,
  resolveOneLoginIssuer,
  stripTrailingSlash,
} from "@/src/ee/features/multi-tenant-sso/oidcDiscovery";

const discoveryTimeoutMs = 5000;
const maxDiscoveryResponseBytes = 1024 * 1024;

const DiscoveryDocSchema = z.object({
  authorization_endpoint: z.string(),
  token_endpoint: z.string(),
  jwks_uri: z.string(),
  issuer: z.string(),
  userinfo_endpoint: z.string().optional(),
});

/** validateSsoConfig rejects SSO configs whose sign-in would fail or fetch internal addresses. */
export async function validateSsoConfig(
  payload: SsoProviderSchema,
): Promise<void> {
  if (payload.authProvider === "github-enterprise")
    return validateGithubEnterpriseBaseUrl(payload);
  return validateOidcDiscoveryDocument(payload);
}

/** validateGithubEnterpriseBaseUrl rejects base URLs that target internal addresses. */
async function validateGithubEnterpriseBaseUrl(
  payload: GithubEnterprisePayload,
): Promise<void> {
  if (!payload.authConfig) return;
  const { baseUrl } = payload.authConfig.enterprise;
  try {
    // token, user and emails endpoints all derive from this host
    await validateWebhookURL(baseUrl, discoveryWhitelistFromEnv(), {
      allowedPorts: "any",
    });
  } catch {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: `GitHub Enterprise base URL "${baseUrl}" must be reachable from the public internet.`,
    });
  }
}

/** validateOidcDiscoveryDocument checks the IdP's discovery doc is reachable, well formed, public, and reports the configured issuer. */
async function validateOidcDiscoveryDocument(
  payload: SsoProviderSchema,
): Promise<void> {
  const issuer = getDiscoveryIssuer(payload);
  if (!issuer) return;

  const discoveryUrl = getDiscoveryUrl(issuer);

  try {
    const resp = await fetchWithSsrfDefense(discoveryUrl);
    const doc = parseDiscoveryDoc(await parseJson(resp));
    await validateUrls(doc);
    validateDiscoveryIssuer(doc, payload, issuer);
  } catch (error) {
    if (error instanceof TRPCError)
      throw prefixError(`OIDC discovery at ${discoveryUrl}: `, error);
    throw error;
  }
}

/** getDiscoveryIssuer returns the provider's OIDC issuer URL (for OneLogin, resolved the same way as at sign-in), or null when the provider has no OIDC discovery (GitHub family is OAuth2-only). */
function getDiscoveryIssuer(payload: SsoProviderSchema): string | null {
  switch (payload.authProvider) {
    case "github":
    case "github-enterprise":
      return null;
    case "google":
      return "https://accounts.google.com";
    case "azure-ad":
      return payload.authConfig
        ? `https://login.microsoftonline.com/${payload.authConfig.tenantId}/v2.0`
        : null;
    case "gitlab":
      return payload.authConfig?.issuer ?? "https://gitlab.com";
    case "auth0":
    case "okta":
    case "authentik":
    case "cognito":
    case "keycloak":
    case "jumpcloud":
    case "custom":
      return payload.authConfig?.issuer ?? null;
    case "onelogin":
      return payload.authConfig
        ? resolveOneLoginIssuer(payload.authConfig.issuer)
        : null;
  }
}

/** fetchWithSsrfDefense fetches url with internal-address blocking and the operator whitelist applied. */
async function fetchWithSsrfDefense(url: string): Promise<Response> {
  try {
    const whitelist = discoveryWhitelistFromEnv();
    // any port: NextAuth's sign-in fetch has no port restriction
    await validateWebhookURL(url, whitelist, { allowedPorts: "any" });
    const result = await fetchWithSecureRedirects(
      url,
      { signal: AbortSignal.timeout(discoveryTimeoutMs) },
      {
        maxRedirects: 0, // OIDC Discovery §4: doc is served directly at the issuer URL
        redirectValidation: {
          validateUrl: validateWebhookURL,
          whitelist,
        },
      },
    );
    return result.response;
  } catch {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message:
        "could not reach the URL. Verify the issuer URL is correct and reachable from the public internet.",
    });
  }
}

/** discoveryWhitelistFromEnv builds the operator exemptions from the internal-address block. */
function discoveryWhitelistFromEnv() {
  return {
    hosts: env.LANGFUSE_SSO_DISCOVERY_WHITELISTED_HOST || [],
    ips: env.LANGFUSE_SSO_DISCOVERY_WHITELISTED_IPS || [],
    ip_ranges: env.LANGFUSE_SSO_DISCOVERY_WHITELISTED_IP_SEGMENTS || [],
  };
}

/** parseJson parses a 2xx response body as JSON up to maxDiscoveryResponseBytes. */
async function parseJson<T = unknown>(response: Response): Promise<T> {
  if (!response.ok) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: `returned ${response.status}. Verify the issuer URL is correct.`,
    });
  }
  const body = await readResponseTextWithLimit(
    response,
    maxDiscoveryResponseBytes,
  );
  try {
    return JSON.parse(body) as T;
  } catch {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "did not return valid JSON.",
    });
  }
}

/** readResponseTextWithLimit reads a UTF-8 response body up to maxBytes and cancels the stream on overflow. */
async function readResponseTextWithLimit(
  response: Response,
  maxBytes: number,
): Promise<string> {
  const contentLength = response.headers.get("content-length")?.trim();
  if (
    contentLength &&
    /^\d+$/.test(contentLength) &&
    Number(contentLength) > maxBytes
  ) {
    await response.body?.cancel().catch(() => {});
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "response body exceeds the 1 MB limit.",
    });
  }

  if (!response.body) {
    return "";
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const chunks: string[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "response body exceeds the 1 MB limit.",
        });
      }
      chunks.push(decoder.decode(value, { stream: true }));
    }
    chunks.push(decoder.decode());
    return chunks.join("");
  } finally {
    reader.releaseLock();
  }
}

/** parseDiscoveryDoc validates body against the discovery-doc schema, throwing when required fields are missing. */
function parseDiscoveryDoc(body: unknown): DiscoveryDoc {
  const parsed = DiscoveryDocSchema.safeParse(body);
  if (!parsed.success) {
    const missing = parsed.error.issues.map((i) => i.path.join("."));
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: `missing required field(s): ${missing.join(", ")}.`,
    });
  }
  return parsed.data;
}

/** validateUrls checks the endpoints NextAuth fetches server-side at sign-in don't target internal addresses. */
async function validateUrls(doc: DiscoveryDoc): Promise<void> {
  const whitelist = discoveryWhitelistFromEnv();
  for (const key of [
    "token_endpoint",
    "jwks_uri",
    "userinfo_endpoint",
  ] as const) {
    const url = doc[key];
    if (!url) continue;
    try {
      await validateWebhookURL(url, whitelist, {
        allowedPorts: "any",
      });
    } catch {
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message: `${key} "${url}" must be reachable from the public internet.`,
      });
    }
  }
}

/** validateDiscoveryIssuer checks the doc reports the configured issuer. */
function validateDiscoveryIssuer(
  doc: DiscoveryDoc,
  payload: SsoProviderSchema,
  issuer: string,
): void {
  // Azure multi-tenant endpoints report the literal `{tenantid}` placeholder
  // as issuer — the tenant is bound at sign-in.
  const azureMultiTenantIds = ["common", "organizations", "consumers"];
  const expectedIssuer =
    payload.authProvider === "azure-ad" &&
    payload.authConfig &&
    azureMultiTenantIds.includes(payload.authConfig.tenantId)
      ? stripTrailingSlash(issuer).replace(
          `/${payload.authConfig.tenantId}/`,
          "/{tenantid}/",
        )
      : stripTrailingSlash(issuer);

  // OIDC Discovery §3: the doc's issuer must match the URL it was fetched from.
  // Trailing slashes trimmed on both sides — Auth0 and friends serve one.
  // The returned issuer is chosen by the remote IdP, so it stays out of the
  // client error. The discovery URL prefix already names what we fetched.
  const returnedIssuer = stripTrailingSlash(doc.issuer);
  if (returnedIssuer !== expectedIssuer) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message:
        "did not report the configured issuer. Check the issuer URL matches exactly.",
    });
  }
}

/** prefixError returns a copy of error with prefix prepended to its message. */
function prefixError(prefix: string, error: TRPCError): TRPCError {
  return new TRPCError({
    code: error.code,
    message: `${prefix}${error.message}`,
  });
}

/** DiscoveryDoc is the slice of the OIDC discovery document the validators inspect. */
type DiscoveryDoc = z.infer<typeof DiscoveryDocSchema>;

type GithubEnterprisePayload = Extract<
  SsoProviderSchema,
  { authProvider: "github-enterprise" }
>;
