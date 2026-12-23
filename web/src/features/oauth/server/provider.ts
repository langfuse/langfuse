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
  type Client,
  type Configuration,
  errors,
  type JWKS,
  type KoaContextWithOIDC,
  type ResourceServer,
} from "oidc-provider";

import { env } from "@/src/env.mjs";

import {
  API_SCOPE_NAMES,
  type ApiScope,
  GATEWAY_SCOPE,
  isApiScope,
  MCP_SCOPES,
} from "../scopes";
import {
  findBuiltInClient,
  GRANT_TTL_SECONDS,
  PrismaOidcAdapter,
} from "./storage";
import {
  ACCESS_TOKEN_PREFIX,
  getGatewayResource,
  getIssuer,
  getMcpResource,
  interactionPath,
  REFRESH_TOKEN_PREFIX,
} from "./utils";

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * isCimdRedirectUri reports whether a client known by its metadata document
 * may use a redirect URI: https, or http on loopback, which native clients use
 * on any port (RFC 8252 §7.3), and without credentials. The provider has
 * already refused URIs that do not parse or carry a fragment. The consent
 * page names the redirect host.
 */
function isCimdRedirectUri(uri: string): boolean {
  const url = new URL(uri);
  if (url.username || url.password) return false;
  return (
    url.protocol === "https:" ||
    (url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname))
  );
}

const MINUTE = 60;
const DAY = 24 * 60 * MINUTE;
const ACCESS_TOKEN_TTL = 15 * MINUTE;

/** METADATA_FIELDS are the RFC 8414 server metadata Langfuse serves; OpenID Connect fields are left out. */
const METADATA_FIELDS = [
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
];

/** defaultResourceFor picks the API when the client names none: the gateway when only its scope is asked, else MCP. */
function defaultResourceFor(ctx: KoaContextWithOIDC): string | undefined {
  const scope = ctx.oidc.params?.scope;
  const apiScopes = (typeof scope === "string" ? scope.split(" ") : []).filter(
    isApiScope,
  );
  if (apiScopes.length === 0) return undefined;
  return apiScopes.every((s) => s === GATEWAY_SCOPE)
    ? getGatewayResource()
    : getMcpResource();
}

/** allowedScopes lists what a client may be granted: a built-in client's own list, or for a client known by its metadata document, the MCP scopes. */
function allowedScopes(client: Client): readonly ApiScope[] {
  if (client.clientIdMetadataDocument) return MCP_SCOPES;
  return findBuiltInClient(client.clientId)?.allowedScopes ?? [];
}

/** resourceServerInfo describes the tokens for one API. The gateway scope is granted for the gateway only, and nothing else is. */
function resourceServerInfo(
  _ctx: KoaContextWithOIDC,
  resource: string,
  client: Client,
): ResourceServer {
  const forGateway = resource === getGatewayResource();
  if (!forGateway && resource !== getMcpResource()) {
    throw new errors.InvalidTarget();
  }
  const scopes = allowedScopes(client).filter(
    (scope) => (scope === GATEWAY_SCOPE) === forGateway,
  );
  return {
    scope: scopes.join(" "),
    audience: resource,
    accessTokenFormat: "opaque",
    accessTokenTTL: ACCESS_TOKEN_TTL,
  };
}

const CLIENT_DOCUMENT_LOG_CONTEXT = "OAuth client metadata document";

/**
 * fetchClientMetadataDocument refuses internal addresses before connecting,
 * where the provider's own guard only closes the socket once connected:
 * hostnames are checked as they resolve, literal addresses here. The
 * provider's dispatcher gives way to ours.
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

const configuration: Configuration = {
  adapter: PrismaOidcAdapter,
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
  clientAuthMethods: ["none"],
  routes: {
    authorization: "/authorize",
    token: "/token",
    revocation: "/revoke",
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
      // A document on this server's own origin could pass for a client of it.
      allowFetch: (_ctx, clientId) =>
        new URL(clientId).origin !== new URL(getIssuer()).origin,
      allowClient: (_ctx, client) =>
        client.redirectUris?.every(isCimdRedirectUri) ?? false,
      cacheDuration: { min: MINUTE, max: 60 * MINUTE },
    },
    resourceIndicators: {
      enabled: true,
      defaultResource: (ctx, _client, oneOf) =>
        oneOf ?? defaultResourceFor(ctx),
      useGrantedResource: () => true,
      getResourceServerInfo: resourceServerInfo,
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
  issueRefreshToken: (_ctx, client) => client.grantTypeAllowed("refresh_token"),
  expiresWithSession: () => false,
  fetch: fetchClientMetadataDocument,
  // Pairwise subjects are an OpenID Connect feature, which is off, so a
  // document's sector_identifier_uri is never fetched; nothing else is
  // fetched for public clients, and every body stays small.
  sectorIdentifierUriValidate: () => false,
  fetchResponseBodyLimits: {
    "client_id metadata document": 5 * 1024,
    jwks_uri: 5 * 1024,
    sector_identifier_uri: 5 * 1024,
  },
  // Public clients cannot be told apart, so every authorization asks for
  // consent and the user picks the organization each time.
  loadExistingGrant: (ctx) => {
    const grantId = ctx.oidc.result?.consent?.grantId;
    return grantId ? ctx.oidc.provider.Grant.find(grantId) : undefined;
  },
  findAccount: (_ctx, sub) => ({ accountId: sub, claims: () => ({ sub }) }),
  interactions: {
    url: (_ctx, interaction) => interactionPath(interaction.uid),
  },
  // Plain text, so no part of a message can become markup.
  renderError: (ctx, out) => {
    ctx.type = "text/plain";
    ctx.body = `Authorization error: ${out.error_description ?? out.error}\n\nReturn to the application and try connecting again.\n`;
  },
};

/** unusedSigningKeys satisfies the provider, which needs a key to start; nothing is signed with it, as access tokens are opaque and no ID tokens are issued. */
async function unusedSigningKeys(): Promise<JWKS> {
  const { privateKey } = await generateKeyPair("ES256", { extractable: true });
  return { keys: [{ ...(await exportJWK(privateKey)), alg: "ES256" }] };
}

/** prefixTokenIds starts a token model's values with a prefix, through generateTokenId, the models' undocumented hook for the opaque value. */
function prefixTokenIds(Token: { prototype: object }, prefix: string): void {
  const model = Token.prototype as { generateTokenId(): string };
  const generateTokenId = model.generateTokenId;
  model.generateTokenId = function () {
    return prefix + generateTokenId.call(this);
  };
}

/** serverMetadata turns the provider's discovery document into RFC 8414 server metadata, listing the API scopes. */
function serverMetadata(discovery: Record<string, unknown>) {
  return {
    ...Object.fromEntries(METADATA_FIELDS.map((key) => [key, discovery[key]])),
    scopes_supported: API_SCOPE_NAMES,
  };
}

async function createOAuthServer() {
  const provider = new Provider(getIssuer(), {
    ...configuration,
    jwks: await unusedSigningKeys(),
  });
  provider.proxy = true;
  prefixTokenIds(provider.AccessToken, ACCESS_TOKEN_PREFIX);
  prefixTokenIds(provider.RefreshToken, REFRESH_TOKEN_PREFIX);
  provider.use(async (ctx, next) => {
    await next();
    // ctx.oidc is only set on the provider's own routes.
    if (ctx.oidc?.route === "discovery") {
      ctx.body = serverMetadata(ctx.body as Record<string, unknown>);
    }
  });
  provider.on("server_error", (_ctx, error) => {
    logger.error("OAuth authorization server error", error);
  });
  // Refused code exchanges and refreshes, replays included, leave a trace.
  provider.on("grant.error", (ctx, error) => {
    logger.warn("OAuth grant refused", {
      clientId: ctx.oidc.client?.clientId,
      error: error.error,
      detail: error.error_detail,
    });
  });
  // Koa composes the middleware anew on every callback() call.
  return { provider, callback: provider.callback() };
}

let oauthServer: ReturnType<typeof createOAuthServer> | undefined;

/** getOAuthServer is the authorization server and its request handler, built once. */
export function getOAuthServer() {
  if (oauthServer === undefined) oauthServer = createOAuthServer();
  return oauthServer;
}

export async function getOAuthCallback() {
  return (await getOAuthServer()).callback;
}
