import { Accordion } from "@/src/components/design-system/Accordion/Accordion";
import { Codeblock as CodeBlock } from "@/src/components/design-system/Codeblock/Codeblock";

export type OAuthServerEndpoints = {
  issuer: string;
  mcpUrl: string;
  metadataUrl: string;
  endpoints: {
    authorize: string;
    token: string;
    register: string;
    revoke: string;
  };
};

/**
 * OAuthDeveloperGuide explains which credential to use and how dynamic and
 * pre-registered OAuth clients connect, for people building an integration.
 */
export function OAuthDeveloperGuide({
  server,
}: {
  server: OAuthServerEndpoints;
}) {
  return (
    <Accordion type="multiple" gap="none">
      <Accordion.Item value="credentials">
        <Accordion.Trigger>OAuth or API keys?</Accordion.Trigger>
        <Accordion.Content>
          <div className="flex flex-col gap-3 pb-4">
            <p>
              <span className="font-bold">OAuth sign-in</span> is for a person
              using an AI client or tool. The app acts as that person, only in
              the one project they picked, and never with more access than they
              chose or still have. They, or a project admin, can disconnect it
              here.
            </p>
            <p>
              <span className="font-bold">Project API keys</span> are for
              servers, SDKs, CI jobs and anything that runs without a person.
              They act as the project, not as a user, and are managed under API
              keys.
            </p>
          </div>
        </Accordion.Content>
      </Accordion.Item>

      <Accordion.Item value="dynamic">
        <Accordion.Trigger>
          Dynamic clients, such as MCP clients
        </Accordion.Trigger>
        <Accordion.Content>
          <div className="flex flex-col gap-3 pb-4">
            <p>
              MCP clients register themselves the first time they connect (OAuth
              dynamic client registration), so there is nothing to set up: give
              them the MCP server URL. Each installation gets its own client ID.
            </p>
            <p>
              The app name is chosen by the app, so Langfuse marks it as
              unverified on the consent screen and shows where the browser will
              be sent back to. To protect users, a self-registered client can
              only use a callback on this computer (localhost), an app link such
              as <code>cursor://</code>, or the callback of a known hosted
              client such as claude.ai, chatgpt.com or vscode.dev.
            </p>
          </div>
        </Accordion.Content>
      </Accordion.Item>

      <Accordion.Item value="static">
        <Accordion.Trigger>
          Static clients: your own app or a third-party integration
        </Accordion.Trigger>
        <Accordion.Content>
          <div className="flex flex-col gap-3 pb-4">
            <p>
              If a tool cannot register itself, register it once and keep the
              returned <code>client_id</code> in its configuration. Then run the
              standard authorization code flow with PKCE (S256) and send the{" "}
              <code>resource</code> parameter set to the MCP server URL.
            </p>
            <p>
              Request <code>scope=mcp:read</code> for read-only access or{" "}
              <code>scope=mcp:write</code> to ask for write access. With{" "}
              <code>mcp</code> the person picks the access level. The token
              response reports what was granted, which is never more than you
              requested.
            </p>
            <CodeBlock
              language="shell"
              value={`curl -X POST ${server.endpoints.register} \\
  -H "Content-Type: application/json" \\
  -d '{
    "client_name": "My internal tool",
    "redirect_uris": ["http://127.0.0.1:8976/callback"]
  }'`}
            />
            <p>Current limits:</p>
            <ul className="list-inside list-disc space-y-1">
              <li>
                Only public clients: there is no client secret, PKCE protects
                the code exchange.
              </li>
              <li>
                Callbacks follow the same rules as dynamic clients. Web apps
                with their own HTTPS callback domain cannot be registered yet.
              </li>
              <li>
                Access tokens are only accepted by the MCP server, not by the
                rest of the public API. Use API keys for that.
              </li>
              <li>
                Access tokens last 1 hour. Refresh tokens last 30 days and
                rotate on every use; reusing an old one disconnects the app.
              </li>
            </ul>
          </div>
        </Accordion.Content>
      </Accordion.Item>

      <Accordion.Item value="endpoints">
        <Accordion.Trigger>Endpoints</Accordion.Trigger>
        <Accordion.Content>
          <div className="pb-4">
            <CodeBlock
              language="shell"
              value={[
                `Issuer               ${server.issuer}`,
                `Server metadata      ${server.metadataUrl}`,
                `Authorization        ${server.endpoints.authorize}`,
                `Token                ${server.endpoints.token}`,
                `Registration         ${server.endpoints.register}`,
                `Revocation           ${server.endpoints.revoke}`,
                `MCP server           ${server.mcpUrl}`,
              ].join("\n")}
            />
          </div>
        </Accordion.Content>
      </Accordion.Item>
    </Accordion>
  );
}
