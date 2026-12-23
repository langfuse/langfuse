/** @vitest-environment node */
import { REAL_CLIENT_DOCUMENTS } from "@/src/__tests__/server/oauth/clientDocuments";
import {
  approve,
  approveConsent,
  browser,
  followToConsent,
  newMember,
  openConsent,
  serveDocument,
  useOAuthServer,
  userApproves,
} from "@/src/__tests__/server/oauth/harness";
import { getMcpResource } from "@/src/features/oauth/server/config";

vi.mock("@/src/env.mjs", async (importOriginal) =>
  (await import("./mocks")).withOAuthServerEnv(
    await importOriginal<{ env: object }>(),
  ),
);
vi.mock("@/src/server/auth", async () => (await import("./mocks")).authModule);

useOAuthServer();

describe("well-known clients, signing in with the documents they publish", () => {
  beforeAll(() => {
    for (const document of Object.values(REAL_CLIENT_DOCUMENTS)) {
      serveDocument(document);
    }
  });

  // Verified means Langfuse knows who gets the code: a well-known client's
  // own backend. A loopback callback reaches any program on the device, and a
  // relay reaches wherever the request says.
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
      // The page forwards the code to chatgpt://, codex://, cursor:// or
      // vscode:// when `state` starts with the matching prefix.
      view: { clientName: "ChatGPT", trust: "unverified", local: false },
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

      const { tokens } = await approve(client, consent, {
        organizationId: orgId,
        access: "read",
      });
      expect(tokens.scope).toBe("prompts:read");
    },
  );
});
