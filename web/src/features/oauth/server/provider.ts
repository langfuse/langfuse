import { createHmac } from "crypto";

import { prisma } from "@langfuse/shared/src/db";
import {
  addSecureOutboundConnectionValidation,
  isIPAddress,
  logger,
  type RequestInitWithDispatcher,
  validateOutboundResolvedIp,
} from "@langfuse/shared/src/server";
import { exportJWK, generateKeyPair, type JWK } from "jose";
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
  MCP_CLIENT_SCOPES,
  OIDC_SCOPES,
} from "../scopes";
import {
  API_SCOPES_METADATA,
  clientSecretMatches,
  generateOAuthApplicationCredentials,
} from "./applications";
import {
  ACCESS_TOKEN_PREFIX,
  getApiResource,
  getGatewayResource,
  getIssuer,
  getMcpResource,
  interactionPath,
  REFRESH_TOKEN_PREFIX,
} from "./config";
import { PrismaOidcAdapter } from "./prismaAdapter";
import { isRegistrableRedirectUri } from "./redirectUris";

const HOUR = 60 * 60;
const DAY = 24 * HOUR;

/** signingKeys outside production falls back to a key that lasts until the process restarts. */
async function signingKeys(): Promise<JWK[]> {
  if (env.LANGFUSE_OAUTH_JWKS) {
    const { keys } = JSON.parse(env.LANGFUSE_OAUTH_JWKS) as { keys?: JWK[] };
    if (!Array.isArray(keys) || keys.length === 0 || !keys.every((k) => k.d)) {
      throw new Error(
        "LANGFUSE_OAUTH_JWKS must be a JSON Web Key Set of private keys",
      );
    }
    return keys;
  }
  if (env.NODE_ENV === "production") {
    throw new Error(
      "LANGFUSE_OAUTH_JWKS is required when LANGFUSE_OAUTH_SERVER_ENABLED is true",
    );
  }
  logger.warn(
    "LANGFUSE_OAUTH_JWKS is not set; ID tokens are signed with a temporary key",
  );
  const { privateKey } = await generateKeyPair("ES256", { extractable: true });
  return [
    { ...(await exportJWK(privateKey)), kid: "dev", alg: "ES256", use: "sig" },
  ];
}

type SigningAlgorithm = NonNullable<
  ClientMetadata["id_token_signed_response_alg"]
>;

function signingAlgorithm(key: JWK): SigningAlgorithm {
  if (key.alg) return key.alg as SigningAlgorithm;
  return key.kty === "RSA" ? "RS256" : "ES256";
}

function requestedScopes(ctx: KoaContextWithOIDC): string[] {
  const scope = ctx.oidc.params?.scope;
  return typeof scope === "string" ? scope.split(" ") : [];
}

/** defaultResourceFor picks the audience when the client names none: the gateway when only its scope is asked, else the public API. */
function defaultResourceFor(ctx: KoaContextWithOIDC): string | undefined {
  const apiScopes = requestedScopes(ctx).filter(isApiScope);
  if (apiScopes.length === 0) return undefined;
  return apiScopes.every((scope) => scope === GATEWAY_SCOPE)
    ? getGatewayResource()
    : getApiResource();
}

/**
 * apiScopesAllowed lists the API scopes a client may be granted. A client
 * identified by its metadata document URL describes itself, so the scopes it
 * lists are ignored and it gets what self-registered MCP clients get.
 */
function apiScopesAllowed(client: {
  clientIdMetadataDocument?: boolean;
  [key: string]: unknown;
}): string[] {
  if (client.clientIdMetadataDocument) return MCP_CLIENT_SCOPES;
  return (client[API_SCOPES_METADATA] as string[] | undefined) ?? [];
}

const REGISTRATION_PATH = "/register";
const MAX_REGISTERED_REDIRECT_URIS = 10;
const MAX_CLIENT_NAME_LENGTH = 200;

function isRegistrableUri(uri: unknown): boolean {
  return (
    typeof uri === "string" &&
    uri.length <= 2000 &&
    isRegistrableRedirectUri(uri)
  );
}

/**
 * restrictSelfRegisteredClient makes a dynamically registered client (RFC
 * 7591) a public client that authenticates with PKCE only, whatever method it
 * asks for, limited to the callbacks and scopes MCP clients may use. The
 * provider has already issued a secret if one was asked for; it is dropped.
 */
function restrictSelfRegisteredClient(metadata: ClientMetadata): void {
  const redirectUris = metadata.redirect_uris ?? [];
  if (
    redirectUris.length > MAX_REGISTERED_REDIRECT_URIS ||
    !redirectUris.every(isRegistrableUri)
  ) {
    throw new errors.InvalidRedirectUri(
      "Use a loopback callback, a private-use scheme, or a supported hosted client callback",
    );
  }
  const name = metadata.client_name;
  if (typeof name === "string" && name.length > MAX_CLIENT_NAME_LENGTH) {
    throw new errors.InvalidClientMetadata(
      `client_name must be at most ${MAX_CLIENT_NAME_LENGTH} characters`,
    );
  }
  delete metadata.client_secret;
  delete metadata.client_secret_expires_at;
  Object.assign(metadata, {
    client_name: (typeof name === "string" && name.trim()) || "MCP client",
    application_type: "native",
    token_endpoint_auth_method: "none",
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    [API_SCOPES_METADATA]: MCP_CLIENT_SCOPES,
  });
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
  return fetch(
    url,
    addSecureOutboundConnectionValidation(options, {
      logContext: CLIENT_DOCUMENT_LOG_CONTEXT,
    }),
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
  const keys = await signingKeys();
  const configuration: Configuration = {
    adapter: PrismaOidcAdapter,
    jwks: { keys },
    cookies: {
      keys: [
        createHmac("sha256", env.NEXTAUTH_SECRET ?? "")
          .update("langfuse-oauth-cookies")
          .digest("base64url"),
      ],
    },
    scopes: Object.keys(OIDC_SCOPES),
    claims: {
      openid: ["sub"],
      profile: ["name", "picture"],
      email: ["email", "email_verified"],
    },
    responseTypes: ["code"],
    pkce: { required: () => true },
    allowOmittingSingleRegisteredRedirectUri: false,
    clientDefaults: {
      // Native clients may use their loopback callbacks on any port (RFC 8252
      // §7.3). MCP clients' metadata documents rarely declare a type.
      application_type: "native",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      id_token_signed_response_alg: signingAlgorithm(keys[0]),
    },
    extraClientMetadata: {
      properties: [API_SCOPES_METADATA],
      // Runs before the provider validates the rest, so what it sets is checked.
      validator(ctx, key, value, metadata) {
        if (ctx?.oidc?.route === "registration") {
          restrictSelfRegisteredClient(metadata);
          return;
        }
        // Metadata documents leave it out; apiScopesAllowed ignores it for them.
        if (
          key === API_SCOPES_METADATA &&
          value !== undefined &&
          (!Array.isArray(value) ||
            !value.every((s) => typeof s === "string" && isApiScope(s)))
        ) {
          throw new errors.InvalidClientMetadata(
            `${API_SCOPES_METADATA} must list Langfuse API scopes`,
          );
        }
      },
    },
    // Secrets are stored hashed, which rules out client_secret_jwt.
    clientAuthMethods: ["client_secret_basic", "none"],
    routes: {
      authorization: "/authorize",
      token: "/token",
      userinfo: "/userinfo",
      jwks: "/jwks",
      revocation: "/revoke",
      introspection: "/introspect",
      registration: REGISTRATION_PATH,
    },
    features: {
      devInteractions: { enabled: false },
      // Open dynamic registration for MCP clients, restricted by
      // restrictSelfRegisteredClient. Registered clients can't be read or
      // changed afterwards.
      registration: {
        enabled: true,
        idFactory: () => generateOAuthApplicationCredentials(false).clientId,
        issueRegistrationAccessToken: false,
      },
      // Off until the Langfuse API verifies DPoP proofs for bound tokens.
      dPoP: { enabled: false },
      // An application may only introspect its own tokens: another one that
      // got hold of a token must not learn its user and organization.
      introspection: {
        enabled: true,
        allowedPolicy: async (_ctx, client, token) =>
          token.clientId === client.clientId,
      },
      revocation: { enabled: true },
      rpInitiatedLogout: { enabled: false },
      pushedAuthorizationRequests: { enabled: false },
      // Clients may use an HTTPS URL as their client_id; the provider fetches
      // the metadata document there instead of requiring registration.
      clientIdMetadataDocument: {
        enabled: true,
        ack: "draft-03",
        // Same callbacks as dynamically registered clients.
        allowClient: async (_ctx, client) =>
          client.redirectUris?.every(isRegistrableRedirectUri) ?? false,
      },
      resourceIndicators: {
        enabled: true,
        defaultResource: (ctx, _client, oneOf) =>
          oneOf ?? defaultResourceFor(ctx),
        useGrantedResource: () => true,
        getResourceServerInfo: (_ctx, resourceIndicator, client) => {
          const forGateway = resourceIndicator === getGatewayResource();
          if (
            !forGateway &&
            resourceIndicator !== getApiResource() &&
            resourceIndicator !== getMcpResource()
          ) {
            throw new errors.InvalidTarget();
          }
          // The gateway scope is granted for the gateway only, and nothing else is.
          const allowed = apiScopesAllowed(client).filter(
            (scope) => (scope === GATEWAY_SCOPE) === forGateway,
          );
          return {
            scope: allowed.filter(isApiScope).join(" "),
            audience: resourceIndicator,
            accessTokenFormat: "opaque",
            accessTokenTTL: HOUR,
          };
        },
      },
    },
    ttl: {
      AccessToken: HOUR,
      AuthorizationCode: 60,
      IdToken: HOUR,
      Interaction: HOUR,
      Session: 14 * DAY,
      Grant: 365 * DAY,
      RefreshToken: 30 * DAY,
    },
    rotateRefreshToken: true,
    // OAuth clients expect refresh tokens without asking for offline_access,
    // and tokens that last as long as their grant, not the browser session.
    issueRefreshToken: async (_ctx, client) =>
      client.grantTypeAllowed("refresh_token"),
    expiresWithSession: async () => false,
    fetch: fetchClientMetadataDocument,
    // Every authorization asks for consent, so the user picks the organization each time.
    loadExistingGrant: async (ctx) => {
      const grantId = ctx.oidc.result?.consent?.grantId;
      return grantId ? ctx.oidc.provider.Grant.find(grantId) : undefined;
    },
    extraTokenClaims: async (_ctx, token) => {
      if (!("grantId" in token) || !token.grantId) return undefined;
      const binding = await prisma.oAuthGrantOrganization.findUnique({
        where: { grantId: token.grantId },
        select: { orgId: true },
      });
      return binding ? { langfuse_org_id: binding.orgId } : undefined;
    },
    findAccount: async (_ctx, sub) => {
      const user = await prisma.user.findUnique({
        where: { id: sub },
        select: {
          id: true,
          name: true,
          email: true,
          emailVerified: true,
          image: true,
        },
      });
      if (!user) return undefined;
      return {
        accountId: user.id,
        claims: async () => ({
          sub: user.id,
          name: user.name ?? undefined,
          picture: user.image ?? undefined,
          email: user.email ?? undefined,
          email_verified: user.emailVerified !== null,
        }),
      };
    },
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
      : Promise.resolve(false);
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
  // Browser-based clients register too, and registration takes no
  // credentials, so any origin may call it.
  provider.use(async (ctx, next) => {
    if (ctx.path === REGISTRATION_PATH) {
      ctx.set({
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "content-type",
        "Access-Control-Allow-Methods": "POST, OPTIONS",
      });
      if (ctx.method === "OPTIONS") {
        ctx.status = 204;
        return;
      }
    }
    await next();
  });
  provider.use(async (ctx, next) => {
    await next();
    if (ctx.oidc?.route === "discovery") {
      const body = ctx.body as Record<string, unknown> & {
        scopes_supported: string[];
      };
      body.scopes_supported = [...body.scopes_supported, ...API_SCOPE_NAMES];
      // Discovery may be cached, so its URLs take the configured issuer's
      // origin, never the request's (possibly forwarded) host.
      const { origin } = new URL(getIssuer());
      ctx.body = Object.fromEntries(
        Object.entries(body).map(([key, value]) =>
          typeof value === "string" &&
          (key.endsWith("_endpoint") || key === "jwks_uri")
            ? [key, `${origin}${new URL(value).pathname}`]
            : [key, value],
        ),
      );
    }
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
