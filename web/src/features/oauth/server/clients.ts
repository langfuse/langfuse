import { type OAuthClient } from "@langfuse/shared/src/db";
import { type ClientMetadata } from "oidc-provider";

import { GATEWAY_SCOPE } from "../scopes";

/** ALLOWED_SCOPES_METADATA is the client metadata listing the scopes a client may be granted. */
export const ALLOWED_SCOPES_METADATA = "langfuse_allowed_scopes";

type BuiltInClient = Pick<
  OAuthClient,
  "clientId" | "name" | "redirectUris" | "allowedScopes"
>;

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
 * published on their own domain, to the https callbacks known to end at their
 * own backend. A client is shown as verified only when the code goes to one
 * of these. Loopback callbacks reach any program on the device, and relays
 * reach wherever the request says, so neither ever is: vscode.dev/redirect
 * forwards to a target in `state`, Postman's callback to its desktop app, and
 * Google Antigravity's asks the user to paste the code into an app.
 */
const TRUSTED_CALLBACKS: ReadonlyMap<string, readonly string[]> = new Map([
  [
    "https://claude.ai/oauth/mcp-oauth-client-metadata",
    ["https://claude.ai/api/mcp/auth_callback"],
  ],
  [
    "https://chatgpt.com/oauth/client.json",
    ["https://chatgpt.com/connector_platform_oauth_redirect"],
  ],
  [
    "https://grok.com/oauth/mcp-client.json",
    [
      "https://grok.com/connectors-oauth-exchange-code/",
      "https://console.x.ai/connectors-oauth-exchange-code/",
    ],
  ],
  [
    "https://cursor.com/oauth/mcp-client.json",
    [
      "https://www.cursor.com/agents/mcp/oauth/callback",
      "https://www.cursor.com/bot/mcp/oauth/callback",
    ],
  ],
  [
    "https://www.perplexity.ai/.well-known/mcp-client.json",
    [
      "https://www.perplexity.ai/rest/connections/oauth_callback",
      "https://www.perplexity.com/rest/connections/oauth_callback",
      "https://enterprise.perplexity.ai/rest/connections/oauth_callback",
      "https://enterprise.perplexity.com/rest/connections/oauth_callback",
    ],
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
 * a well-known client's own backend, "langfuse" for one of Langfuse's own apps,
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
 * findClientMetadata loads a built-in client as a public native PKCE client.
 * Other clients are known by their metadata document, which the provider
 * always reads itself.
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
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    application_type: "native",
    token_endpoint_auth_method: "none",
    [ALLOWED_SCOPES_METADATA]: client.allowedScopes,
  };
}

/** clientDisplayName is a client's name as it can be shown: without control or formatting characters, which can make it read as another name, and bounded. */
export function clientDisplayName(name: string): string {
  return name
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .trim()
    .slice(0, 120);
}
