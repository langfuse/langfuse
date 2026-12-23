/** @vitest-environment node */
import {
  Client,
  StreamableHTTPClientTransport,
  UnauthorizedError,
  type OAuthClientInformationMixed,
  type OAuthClientMetadata,
  type OAuthClientProvider,
  type OAuthTokens,
} from "@modelcontextprotocol/client";

import { REAL_CLIENT_DOCUMENTS } from "@/src/__tests__/server/oauth/clientDocuments";
import {
  approve,
  issuerFetch,
  newMember,
  openConsent,
  redeem,
  serveDocument,
  useOAuthServer,
} from "@/src/__tests__/server/oauth/harness";
import { getMcpResource } from "@/src/features/oauth/server/utils";

vi.mock("@/src/env.mjs", async (importOriginal) =>
  (await import("./mocks")).withOAuthServerEnv(
    await importOriginal<{ env: object }>(),
  ),
);
vi.mock("@/src/server/auth", async () => (await import("./mocks")).authModule);

useOAuthServer();

beforeAll(() => {
  for (const document of Object.values(REAL_CLIENT_DOCUMENTS)) {
    serveDocument(document);
  }
});

describe("well-known clients, signing in with the documents they publish", () => {
  // Verified means Langfuse knows who gets the code: a well-known client's
  // own backend, or for ChatGPT its own apps. A loopback callback reaches any
  // program on the device, and other relays reach wherever the request says.
  it.each([
    {
      document: REAL_CLIENT_DOCUMENTS.claudeConnectors,
      redirectUri: "https://claude.ai/api/mcp/auth_callback",
      view: { clientName: "Claude", trust: "verified", local: false },
    },
    {
      // Lists private_key_jwt first; none, the method this server allows, too.
      document: REAL_CLIENT_DOCUMENTS.chatGpt,
      redirectUri: "https://chatgpt.com/connector_platform_oauth_redirect",
      // The page forwards the code to OpenAI's own apps (chatgpt://, codex://,
      // its editor extensions) when `state` starts with the matching prefix.
      view: { clientName: "ChatGPT", trust: "verified", local: false },
    },
    {
      // cursor.com's bot callback redirects the code to a grokbot:// app.
      document: REAL_CLIENT_DOCUMENTS.cursor,
      redirectUri: "https://www.cursor.com/bot/mcp/oauth/callback",
      view: { clientName: "Cursor", trust: "unverified", local: false },
    },
    {
      // The same document's loopback callback is a local program.
      document: REAL_CLIENT_DOCUMENTS.cursor,
      redirectUri: "http://127.0.0.1:8787/callback",
      view: { clientName: "Cursor", trust: "unverified", local: true },
    },
    {
      // Port-less loopback callbacks match any port (RFC 8252 §7.3).
      document: REAL_CLIENT_DOCUMENTS.claudeCode,
      redirectUri: "http://localhost:53682/callback",
      view: { clientName: "Claude Code", trust: "unverified", local: true },
    },
    {
      document: REAL_CLIENT_DOCUMENTS.codex,
      redirectUri: "http://127.0.0.1:1455/callback",
      view: { clientName: "Codex", trust: "unverified", local: true },
    },
    {
      // vscode.dev/redirect relays the code to a target named in state.
      document: REAL_CLIENT_DOCUMENTS.vsCode,
      redirectUri: "https://vscode.dev/redirect",
      view: {
        clientName: "Visual Studio Code",
        trust: "unverified",
        local: false,
      },
    },
    {
      // Postman's callback hands the code to its desktop app.
      document: REAL_CLIENT_DOCUMENTS.postman,
      redirectUri: "https://oauth.pstmn.io/v1/callback",
      view: { clientName: "Postman", trust: "unverified", local: false },
    },
  ])(
    "$view.clientName on $redirectUri: $view.trust, local $view.local",
    async ({ document, redirectUri, view }) => {
      const { orgId } = await newMember();
      const client = { clientId: document.client_id, redirectUri };
      const consent = await openConsent(client, {
        scope: "prompts:read prompts:write",
        resource: getMcpResource(),
      });
      expect(consent.view).toMatchObject({
        ...view,
        clientHost: new URL(document.client_id).host,
        scopes: ["prompts:read", "prompts:write"],
      });

      const callback = await approve(consent, {
        organizationId: orgId,
        scopes: ["prompts:read"],
      });
      const tokens = await (await redeem(consent, callback)).json();
      expect(tokens.scope).toBe("prompts:read");
    },
  );
});

/**
 * ClaudeCodeAuth is the MCP SDK's OAuth client as Claude Code configures it:
 * identified by its metadata document, with a loopback callback. The SDK
 * sends the user to `authorizationUrl` and the test plays the user.
 */
class ClaudeCodeAuth implements OAuthClientProvider {
  readonly clientMetadataUrl = REAL_CLIENT_DOCUMENTS.claudeCode.client_id;
  readonly redirectUrl = "http://localhost:33218/callback";
  authorizationUrl: URL | undefined;
  private information: OAuthClientInformationMixed | undefined;
  private savedTokens: OAuthTokens | undefined;
  private verifier = "";

  get clientMetadata(): OAuthClientMetadata {
    const document = REAL_CLIENT_DOCUMENTS.claudeCode;
    return {
      ...document,
      redirect_uris: [this.redirectUrl],
      grant_types: [...document.grant_types],
      response_types: [...document.response_types],
    };
  }
  clientInformation() {
    return this.information;
  }
  saveClientInformation(information: OAuthClientInformationMixed) {
    this.information = information;
  }
  tokens() {
    return this.savedTokens;
  }
  saveTokens(tokens: OAuthTokens) {
    this.savedTokens = tokens;
  }
  redirectToAuthorization(url: URL) {
    this.authorizationUrl = url;
  }
  saveCodeVerifier(verifier: string) {
    this.verifier = verifier;
  }
  codeVerifier() {
    return this.verifier;
  }
}

describe("the MCP TypeScript SDK as an MCP client", () => {
  /** connect opens an MCP session at the real MCP URL, through issuerFetch. */
  const connect = async (auth: ClaudeCodeAuth) => {
    const transport = new StreamableHTTPClientTransport(
      new URL(getMcpResource()),
      { authProvider: auth, fetch: issuerFetch },
    );
    const client = new Client({ name: "Claude Code", version: "2.1.81" });
    await client.connect(transport);
    return { client, transport };
  };

  it("discovers the server from the 401, signs in by metadata document and calls only the tools it was granted", async () => {
    const { orgId, projectId } = await newMember();
    serveDocument(REAL_CLIENT_DOCUMENTS.claudeCode);
    const auth = new ClaudeCodeAuth();

    // Without a token MCP answers 401 with its resource metadata; the SDK
    // follows it to this server, finds it accepts metadata documents and
    // sends the user to authorize.
    const transport = new StreamableHTTPClientTransport(
      new URL(getMcpResource()),
      { authProvider: auth, fetch: issuerFetch },
    );
    await expect(
      new Client({ name: "Claude Code", version: "2.1.81" }).connect(transport),
    ).rejects.toBeInstanceOf(UnauthorizedError);
    const authorizationUrl = auth.authorizationUrl!;
    expect(authorizationUrl.searchParams.get("client_id")).toBe(
      REAL_CLIENT_DOCUMENTS.claudeCode.client_id,
    );
    expect(authorizationUrl.searchParams.get("resource")).toBe(
      getMcpResource(),
    );
    expect(authorizationUrl.searchParams.get("code_challenge_method")).toBe(
      "S256",
    );

    // The user approves read access to the organization.
    const go = browser();
    const consent = await followToConsent(go, authorizationUrl);
    expect(consent.view).toMatchObject({
      clientName: "Claude Code",
      verified: false,
      local: true,
    });
    const callback = await approveConsent(
      { go, ...consent },
      { organizationId: orgId, access: "read" },
    );
    expect(callback.origin + callback.pathname).toBe(auth.redirectUrl);
    // The SDK checks state and iss (RFC 9207) before it redeems the code.
    await transport.finishAuth(callback.searchParams);
    expect(auth.tokens()?.scope?.split(" ")).not.toContain("prompts:write");

    const { client } = await connect(auth);
    const { tools } = await client.listTools();
    const names = tools.map((tool) => tool.name);
    expect(names).toContain("listPrompts");

    const listed = await client.callTool({
      name: "listPrompts",
      arguments: { projectId },
    });
    expect(listed.isError).toBeFalsy();

    // Writing prompts was not granted, so MCP refuses the call.
    await expect(
      client.callTool({
        name: "createTextPrompt",
        arguments: { projectId, name: "denied", prompt: "hello" },
      }),
    ).rejects.toThrow('The "prompts:CUD" permission is required');
    await client.close();
  });

  it("refreshes an expired session with its refresh token, without the user", async () => {
    const { orgId } = await newMember();
    serveDocument(REAL_CLIENT_DOCUMENTS.claudeCode);
    const auth = new ClaudeCodeAuth();
    const first = new StreamableHTTPClientTransport(new URL(getMcpResource()), {
      authProvider: auth,
      fetch: issuerFetch,
    });
    await expect(
      new Client({ name: "Claude Code", version: "2.1.81" }).connect(first),
    ).rejects.toBeInstanceOf(UnauthorizedError);
    const go = browser();
    const consent = await followToConsent(go, auth.authorizationUrl!);
    await first.finishAuth(
      (
        await approveConsent(
          { go, ...consent },
          { organizationId: orgId, access: "read" },
        )
      ).searchParams,
    );

    // The access token stops working; the SDK refreshes on the 401.
    const { refresh_token } = auth.tokens()!;
    auth.saveTokens({ ...auth.tokens()!, access_token: "lf_oat_expired" });
    auth.authorizationUrl = undefined;
    const { client } = await connect(auth);
    await client.listTools();
    expect(auth.authorizationUrl).toBeUndefined();
    expect(auth.tokens()!.refresh_token).not.toBe(refresh_token);
    await client.close();
  });
});
