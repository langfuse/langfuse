import { createHmac, generateKeyPairSync } from "crypto";

import {
  addSecureOutboundConnectionValidation,
  isIPAddress,
  logger,
  recordIncrement,
  type RequestInitWithDispatcher,
  validateOutboundResolvedIp,
} from "@langfuse/shared/src/server";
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
import { findBuiltInClient, PrismaOidcAdapter, TTL_SECONDS } from "./storage";
import {
  getGatewayResource,
  getIssuer,
  getMcpResource,
  interactionPath,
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
    accessTokenTTL: TTL_SECONDS.AccessToken,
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
  const documentUrl = new URL(url instanceof Request ? url.url : url);
  const count = (outcome: string) =>
    recordIncrement("langfuse.oauth.client_metadata_fetch", 1, {
      outcome,
      client: clientMetricTag(documentUrl.href),
    });
  try {
    if (isIPAddress(documentUrl.hostname)) {
      validateOutboundResolvedIp({
        hostname: documentUrl.hostname,
        ip: documentUrl.hostname,
        whitelist: { hosts: [], ips: [], ip_ranges: [] },
        logContext: CLIENT_DOCUMENT_LOG_CONTEXT,
      });
    }
    // A redirect could lead past the check above; the draft forbids following one.
    const response = await fetch(
      url,
      addSecureOutboundConnectionValidation(
        { ...options, redirect: "error" },
        { logContext: CLIENT_DOCUMENT_LOG_CONTEXT },
      ),
    );
    count(response.ok ? "ok" : `http_${response.status}`);
    return response;
  } catch (error) {
    count("failed");
    throw error;
  }
}

/**
 * KNOWN_CLIENT_HOSTS publish the metadata documents of well-known clients.
 * Metrics tag any other client as "other", so publishing a document never
 * adds a tag value.
 */
const KNOWN_CLIENT_HOSTS = new Set([
  "claude.ai",
  "chatgpt.com",
  "cursor.com",
  "vscode.dev",
  "www.postman.com",
]);

function clientMetricTag(clientId: unknown): string {
  if (typeof clientId !== "string") return "none";
  if (findBuiltInClient(clientId)) return clientId;
  if (!URL.canParse(clientId)) return "other";
  const { host } = new URL(clientId);
  return KNOWN_CLIENT_HOSTS.has(host) ? host : "other";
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
      // oidc-provider ships each new draft of this spec in a minor release.
      // Naming the draft we tested makes startup fail when an upgrade moves to
      // a newer one, instead of silently changing which clients can sign in;
      // review that draft's changes before updating this value.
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
  ttl: TTL_SECONDS,
  rotateRefreshToken: true,
  // OAuth clients expect refresh tokens without asking for offline_access,
  // and tokens that last as long as their grant, not the browser session.
  issueRefreshToken: (_ctx, client) => client.grantTypeAllowed("refresh_token"),
  expiresWithSession: () => false,
  fetch: fetchClientMetadataDocument,
  // Pairwise subjects are an OpenID Connect feature, which is off, so a
  // document's sector_identifier_uri is never fetched; nothing else but the
  // document itself is fetched for public clients.
  sectorIdentifierUriValidate: () => false,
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

/**
 * unusedSigningKeys satisfies the provider, which needs a key to start;
 * nothing is signed with it, as access tokens are opaque and no ID tokens are
 * issued. It is P-256 rather than post-quantum ML-DSA because the OpenSSL FIPS
 * provider of the FIPS images cannot generate ML-DSA keys, so the server
 * would not start there.
 */
function unusedSigningKeys(): JWKS {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  return { keys: [{ ...privateKey.export({ format: "jwk" }), alg: "ES256" }] };
}

/** serverMetadata turns the provider's discovery document into RFC 8414 server metadata, listing the API scopes. */
function serverMetadata(discovery: Record<string, unknown>) {
  return {
    ...Object.fromEntries(METADATA_FIELDS.map((key) => [key, discovery[key]])),
    // oidc-provider leaves this out, which RFC 8414 reads as
    // client_secret_basic; revocation accepts what the token endpoint does.
    revocation_endpoint_auth_methods_supported:
      discovery.token_endpoint_auth_methods_supported,
    scopes_supported: API_SCOPE_NAMES,
  };
}

function createOAuthServer() {
  const provider = new Provider(getIssuer(), {
    ...configuration,
    jwks: unusedSigningKeys(),
  });
  provider.proxy = true;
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
  // An unknown client has no ctx.oidc.client, so its ID comes from the request.
  provider.on("authorization.error", (ctx, error) => {
    logger.info("OAuth sign-in refused", {
      clientId: ctx.oidc.params?.client_id,
      userId: ctx.oidc.session?.accountId,
      error: error.error,
      description: error.error_description,
      detail: error.error_detail,
    });
  });
  provider.on("grant.success", (ctx) => {
    recordIncrement("langfuse.oauth.token", 1, {
      grant_type: String(ctx.oidc.params?.grant_type),
      outcome: "success",
      client: clientMetricTag(ctx.oidc.client?.clientId),
    });
  });
  // Refused code exchanges and refreshes, replays included, leave a trace.
  provider.on("grant.error", (ctx, error) => {
    const clientId = ctx.oidc.client?.clientId ?? ctx.oidc.params?.client_id;
    const grantType = String(ctx.oidc.params?.grant_type);
    recordIncrement("langfuse.oauth.token", 1, {
      grant_type: grantType,
      outcome: "error",
      error: error.error,
      client: clientMetricTag(clientId),
    });
    logger.info("OAuth grant refused", {
      clientId,
      grantType,
      grantId: ctx.oidc.entities.Grant?.jti,
      userId: ctx.oidc.entities.Account?.accountId,
      error: error.error,
      description: error.error_description,
      detail: error.error_detail,
    });
  });
  // Koa composes the middleware anew on every callback() call.
  return { provider, callback: provider.callback() };
}

let oauthServer: ReturnType<typeof createOAuthServer> | undefined;

/**
 * getOAuthServer is the authorization server and its request handler, built
 * on first use. Every process, and every hot reload, builds its own, so what
 * must outlive a request is kept in Postgres and the cookie keys come from
 * NEXTAUTH_SECRET.
 */
export function getOAuthServer() {
  if (oauthServer === undefined) oauthServer = createOAuthServer();
  return oauthServer;
}
