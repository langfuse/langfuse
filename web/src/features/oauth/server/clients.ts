import { type ClientMetadata } from "oidc-provider";

import { type ApiScope, GATEWAY_SCOPE } from "../scopes";

type BuiltInClient = {
  clientId: string;
  name: string;
  redirectUris: string[];
  /** allowedScopes are the most a grant to the client may hold. */
  allowedScopes: ApiScope[];
};

/**
 * BUILT_IN_CLIENTS are Langfuse's own applications, defined here rather than
 * registered, so every instance knows them. Their oauth_clients row only
 * anchors grants; the provider reads their metadata from this list.
 */
const BUILT_IN_CLIENTS: readonly BuiltInClient[] = [
  {
    // Credential helpers that sign in to the AI gateway as the user.
    clientId: "langfuse-ai-gateway",
    name: "Langfuse AI gateway",
    // Native loopback callbacks match on any port (RFC 8252 §7.3).
    redirectUris: ["http://127.0.0.1/callback"],
    allowedScopes: [GATEWAY_SCOPE],
  },
];

/**
 * TRUSTED_CALLBACKS maps the metadata document URLs of well-known clients,
 * published on their own domain, to the https callbacks known to keep the
 * code with that client: its backend, or its own web origin. A client is
 * shown as verified only when the code goes to one of these. Loopback
 * callbacks reach any program on the device, and relays hand the code on, so
 * neither ever is: vscode.dev/redirect and ChatGPT's connector callback
 * forward it to a target picked by `state` (ChatGPT's to chatgpt://, codex://,
 * codex-dev://, cursor:// or vscode://, among others); Cursor's, Grok's and
 * Postman's pass it to their desktop apps; Google Antigravity's asks the user
 * to paste it into one. A callback whose page cannot be inspected, such as
 * Perplexity's behind a bot challenge, is not listed either.
 */
const TRUSTED_CALLBACKS: ReadonlyMap<string, readonly string[]> = new Map([
  [
    "https://claude.ai/oauth/mcp-oauth-client-metadata",
    ["https://claude.ai/api/mcp/auth_callback"],
  ],
  [
    "https://www.notion.so/oauth/mcp-client-metadata.json",
    ["https://www.notion.so/workflows/mcp/oauth/callback"],
  ],
  [
    "https://replit.com/oauth/client.json",
    ["https://replit.com/connectors/oauth/callback"],
  ],
  [
    "https://api.lovable.dev/.well-known/oauth-client",
    ["https://api.lovable.dev/workspaces/connectors/mcp/oauth/callback"],
  ],
  [
    "https://huggingface.co/chat/api/mcp/oauth/client-metadata",
    ["https://huggingface.co/chat/api/mcp/oauth/callback"],
  ],
  [
    "https://dust.tt/.well-known/oauth-client.json",
    ["https://dust.tt/oauth/mcp/finalize"],
  ],
  [
    "https://app.lobehub.com/oauth/connector/client-metadata.json",
    ["https://app.lobehub.com/oauth/connector/callback"],
  ],
]);

/**
 * ClientTrust is what Langfuse knows of who receives the code: "verified" for
 * a well-known client keeping it on its backend or own web origin, "langfuse"
 * for one of Langfuse's own apps,
 * which runs on the user's device where another program could pose as it,
 * and "unverified" for anyone else.
 */
export type ClientTrust = "verified" | "langfuse" | "unverified";

export function clientTrust(
  clientId: string,
  redirectUri: string,
): ClientTrust {
  if (TRUSTED_CALLBACKS.get(clientId)?.includes(redirectUri)) return "verified";
  if (findBuiltInClient(clientId)) return "langfuse";
  return "unverified";
}

export function findBuiltInClient(clientId: string): BuiltInClient | undefined {
  return BUILT_IN_CLIENTS.find((client) => client.clientId === clientId);
}

/**
 * findClientMetadata loads a built-in client as a public client; the
 * provider's client defaults make it a native PKCE client. Other clients are
 * known by their metadata document, which the provider always reads itself.
 */
export function findClientMetadata(
  clientId: string,
): ClientMetadata | undefined {
  const client = findBuiltInClient(clientId);
  if (!client) return undefined;
  return {
    client_id: client.clientId,
    client_name: client.name,
    redirect_uris: client.redirectUris,
    token_endpoint_auth_method: "none",
  };
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * isCimdRedirectUri reports whether a client known by its metadata document
 * may use a redirect URI: https, or http on loopback, which native clients use
 * on any port (RFC 8252 §7.3), and without credentials. The provider has
 * already refused URIs that do not parse or carry a fragment. The consent
 * page names the redirect host.
 */
export function isCimdRedirectUri(uri: string): boolean {
  const url = new URL(uri);
  if (url.username || url.password) return false;
  return (
    url.protocol === "https:" ||
    (url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname))
  );
}

/** clientDisplayName is a client's name as it can be shown: without control or formatting characters, which can make it read as another name, and bounded. */
export function clientDisplayName(name: string): string {
  return name
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .trim()
    .slice(0, 120);
}
