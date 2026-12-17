import { createHmac } from "crypto";

import {
  addSecureOutboundConnectionValidation,
  isIPAddress,
  logger,
  type RequestInitWithDispatcher,
  validateOutboundResolvedIp,
} from "@langfuse/shared/src/server";
import { exportJWK, generateKeyPair } from "jose";
import Provider, {
  type ClientMetadata,
  type Configuration,
  errors,
  type KoaContextWithOIDC,
} from "oidc-provider";

import { env } from "@/src/env.mjs";

import {
  API_SCOPE_NAMES,
  GATEWAY_SCOPE,
  isApiScope,
  MCP_SCOPES,
} from "../scopes";
import { ALLOWED_SCOPES_METADATA, clientSecretMatches } from "./clients";
import {
  ACCESS_TOKEN_PREFIX,
  getGatewayResource,
  getIssuer,
  getMcpResource,
  interactionPath,
  REFRESH_TOKEN_PREFIX,
} from "./config";
import { GRANT_TTL_SECONDS } from "./grants";
import { PrismaOidcAdapter } from "./prismaAdapter";
import { isCimdRedirectUri } from "./redirectUris";

const MINUTE = 60;
const DAY = 24 * 60 * MINUTE;
const ACCESS_TOKEN_TTL = 15 * MINUTE;

/** The RFC 8414 metadata Langfuse serves; OpenID Connect fields are left out. */
const DISCOVERY_FIELDS = [
  "issuer",
  "authorization_endpoint",
  "token_endpoint",
  "revocation_endpoint",
  "response_types_supported",
  "response_modes_supported",
  "grant_types_supported",
  "code_challenge_methods_supported",
  "token_endpoint_auth_methods_supported",
  "revocation_endpoint_auth_methods_supported",
  "authorization_response_iss_parameter_supported",
  "client_id_metadata_document_supported",
  "scopes_supported",
];

function requestedScopes(ctx: KoaContextWithOIDC): string[] {
  const scope = ctx.oidc.params?.scope;
  return typeof scope === "string" ? scope.split(" ") : [];
}

/** defaultResourceFor picks the API when the client names none: the gateway when only its scope is asked, else MCP. */
function defaultResourceFor(ctx: KoaContextWithOIDC): string | undefined {
  const apiScopes = requestedScopes(ctx).filter(isApiScope);
  if (apiScopes.length === 0) return undefined;
  return apiScopes.every((scope) => scope === GATEWAY_SCOPE)
    ? getGatewayResource()
    : getMcpResource();
}

/** allowedScopes lists what a client may be granted: what an admin registered, or for a client known by its metadata document, the MCP scopes. */
function allowedScopes(client: {
  clientIdMetadataDocument?: boolean;
  [key: string]: unknown;
}): string[] {
  if (client.clientIdMetadataDocument) return MCP_SCOPES;
  return (client[ALLOWED_SCOPES_METADATA] as string[] | undefined) ?? [];
}

const CLIENT_DOCUMENT_LOG_CONTEXT = "OAuth client metadata document";

/**
 * fetchClientMetadataDocument refuses internal addresses before connecting;
 * the provider's own guard only closes the socket once it is connected.
 * Hostnames are checked as they resolve, so DNS rebinding is covered, but a
 * literal address is never looked up and is checked here. The provider's
 * dispatcher is dropped, as addSecureOutboundConnectionValidation keeps one it
 * is given.
 */
async function fetchClientMetadataDocument(
  url: string | URL | Request,
  { dispatcher: _dispatcher, ...options }: RequestInitWithDispatcher = {},
): Promise<Response> {
  const { hostname } = new URL(url instanceof Request ? url.url : url);
  if (isIPAddress(hostname)) {
    validateOutboundResolvedIp({
      hostname,
      ip: hostname,
      whitelist: { hosts: [], ips: [], ip_ranges: [] },
      logContext: CLIENT_DOCUMENT_LOG_CONTEXT,
    });
  }
  // A redirect could lead past the check above; the draft forbids following one.
  return fetch(
    url,
    addSecureOutboundConnectionValidation(
      { ...options, redirect: "error" },
      { logContext: CLIENT_DOCUMENT_LOG_CONTEXT },
    ),
  );
}

function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
}

async function createProvider(): Promise<Provider> {
  // Access tokens are opaque and no ID tokens are issued, so nothing is signed
  // with this key; the provider only needs one to start.
  const { privateKey } = await generateKeyPair("ES256", { extractable: true });
  const configuration: Configuration = {
    adapter: PrismaOidcAdapter,
    jwks: { keys: [{ ...(await exportJWK(privateKey)), alg: "ES256" }] },
    cookies: {
      keys: [
        createHmac("sha256", env.NEXTAUTH_SECRET ?? "")
          .update("langfuse-oauth-cookies")
          .digest("base64url"),
      ],
    },
    scopes: [],
    responseTypes: ["code"],
    pkce: { required: () => true },
    allowOmittingSingleRegisteredRedirectUri: false,
    clientDefaults: {
      // Native clients may use their loopback callbacks on any port (RFC 8252
      // §7.3). MCP clients' metadata documents rarely declare a type.
      application_type: "native",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      id_token_signed_response_alg: "ES256",
    },
    extraClientMetadata: {
      properties: [ALLOWED_SCOPES_METADATA],
      validator(_ctx, key, value) {
        if (
          key === ALLOWED_SCOPES_METADATA &&
          value !== undefined &&
          (!Array.isArray(value) ||
            !value.every((s) => typeof s === "string" && isApiScope(s)))
        ) {
          throw new errors.InvalidClientMetadata(
            `${ALLOWED_SCOPES_METADATA} must list Langfuse API scopes`,
          );
        }
      },
    },
    clientAuthMethods: ["none", "client_secret_basic"],
    routes: {
      authorization: "/authorize",
      token: "/token",
      revocation: "/revoke",
      jwks: "/jwks",
    },
    features: {
      devInteractions: { enabled: false },
      userinfo: { enabled: false },
      dPoP: { enabled: false },
      revocation: { enabled: true },
      rpInitiatedLogout: { enabled: false },
      pushedAuthorizationRequests: { enabled: false },
      clientIdMetadataDocument: {
        enabled: true,
        ack: "draft-03",
        allowClient: async (_ctx, client) =>
          client.redirectUris?.every(isCimdRedirectUri) ?? false,
      },
      resourceIndicators: {
        enabled: true,
        defaultResource: (ctx, _client, oneOf) =>
          oneOf ?? defaultResourceFor(ctx),
        useGrantedResource: () => true,
        getResourceServerInfo: (_ctx, resourceIndicator, client) => {
          const forGateway = resourceIndicator === getGatewayResource();
          if (!forGateway && resourceIndicator !== getMcpResource()) {
            throw new errors.InvalidTarget();
          }
          // The gateway scope is granted for the gateway only, and nothing else is.
          const scope = allowedScopes(client)
            .filter(isApiScope)
            .filter((s) => (s === GATEWAY_SCOPE) === forGateway);
          return {
            scope: scope.join(" "),
            audience: resourceIndicator,
            accessTokenFormat: "opaque",
            accessTokenTTL: ACCESS_TOKEN_TTL,
          };
        },
      },
    },
    ttl: {
      AccessToken: ACCESS_TOKEN_TTL,
      AuthorizationCode: MINUTE,
      Interaction: 10 * MINUTE,
      Session: 60 * MINUTE,
      Grant: GRANT_TTL_SECONDS,
      RefreshToken: 30 * DAY,
    },
    rotateRefreshToken: true,
    // OAuth clients expect refresh tokens without asking for offline_access,
    // and tokens that last as long as their grant, not the browser session.
    issueRefreshToken: async (_ctx, client) =>
      client.grantTypeAllowed("refresh_token"),
    expiresWithSession: async () => false,
    fetch: fetchClientMetadataDocument,
    // Public clients cannot be told apart, so every authorization asks for
    // consent and the user picks the organization each time.
    loadExistingGrant: async (ctx) => {
      const grantId = ctx.oidc.result?.consent?.grantId;
      return grantId ? ctx.oidc.provider.Grant.find(grantId) : undefined;
    },
    findAccount: async (_ctx, sub) => ({
      accountId: sub,
      claims: async () => ({ sub }),
    }),
    interactions: {
      url: (_ctx, interaction) => interactionPath(interaction.uid),
    },
    renderError: async (ctx, out) => {
      ctx.type = "html";
      ctx.body = `<!doctype html><html><head><meta charset="utf-8"><title>Authorization error</title></head><body style="font-family:sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem"><h1>Authorization error</h1><p>${escapeHtml(
        String(out.error_description ?? out.error),
      )}</p><p>Return to the application and try connecting again.</p></body></html>`;
    },
  };

  const provider = new Provider(getIssuer(), configuration);
  provider.proxy = true;
  provider.Client.prototype.compareClientSecret = function (
    this: { clientSecret?: string },
    actual: string,
  ) {
    return this.clientSecret
      ? clientSecretMatches(actual, this.clientSecret)
      : false;
  };
  for (const [Token, prefix] of [
    [provider.AccessToken, ACCESS_TOKEN_PREFIX],
    [provider.RefreshToken, REFRESH_TOKEN_PREFIX],
  ] as const) {
    // generateTokenId is the models' undocumented hook for the opaque token value.
    const proto = Token.prototype as unknown as {
      generateTokenId(this: unknown): string;
    };
    const generateTokenId = proto.generateTokenId;
    proto.generateTokenId = function () {
      return `${prefix}${generateTokenId.call(this)}`;
    };
  }
  provider.use(async (ctx, next) => {
    await next();
    if (ctx.oidc?.route !== "discovery") return;
    const body = ctx.body as Record<string, unknown>;
    // Discovery may be cached, so its URLs take the configured issuer's
    // origin, never the request's (possibly forwarded) host.
    const { origin } = new URL(getIssuer());
    ctx.body = Object.fromEntries(
      DISCOVERY_FIELDS.flatMap((key) => {
        const value = key === "scopes_supported" ? API_SCOPE_NAMES : body[key];
        if (value === undefined) return [];
        return [
          [
            key,
            typeof value === "string" && key.endsWith("_endpoint")
              ? `${origin}${new URL(value).pathname}`
              : value,
          ],
        ];
      }),
    );
  });
  provider.on("server_error", (_ctx, error) => {
    logger.error("OAuth authorization server error", error);
  });
  return provider;
}

let providerPromise: Promise<Provider> | undefined;

export function getOAuthProvider(): Promise<Provider> {
  if (providerPromise === undefined) {
    providerPromise = createProvider().catch((error) => {
      providerPromise = undefined;
      throw error;
    });
  }
  return providerPromise;
}

/** clientMetadataError validates client metadata as the provider will load it, returning why it is refused. */
export async function clientMetadataError(
  metadata: ClientMetadata,
): Promise<string | undefined> {
  const provider = await getOAuthProvider();
  try {
    await provider.Client.validate(metadata);
    return undefined;
  } catch (error) {
    return (
      (error as { error_description?: string }).error_description ??
      "Invalid client metadata"
    );
  }
}
