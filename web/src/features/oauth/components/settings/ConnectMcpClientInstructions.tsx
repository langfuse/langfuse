import { useState } from "react";

import { Codeblock as CodeBlock } from "@/src/components/design-system/Codeblock/Codeblock";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";

type McpClientId = "claude-code" | "cursor" | "vscode" | "hosted" | "other";

const CLIENT_TABS: { value: McpClientId; label: string }[] = [
  { value: "claude-code", label: "Claude Code" },
  { value: "cursor", label: "Cursor" },
  { value: "vscode", label: "VS Code" },
  { value: "hosted", label: "Claude.ai / ChatGPT" },
  { value: "other", label: "Other clients" },
];

/**
 * ConnectMcpClientInstructions shows how to add the Langfuse MCP server to
 * common clients with OAuth sign-in, so no API key has to be copied.
 */
export function ConnectMcpClientInstructions({ mcpUrl }: { mcpUrl: string }) {
  const [client, setClient] = useState<McpClientId>("claude-code");

  return (
    <div className="flex flex-col gap-4">
      <Tabs value={client} onValueChange={(v) => setClient(v as McpClientId)}>
        <Tabs.List variant="inset" size="md" layout="packed">
          {CLIENT_TABS.map((tab) => (
            <Tabs.Trigger key={tab.value} value={tab.value} label={tab.label} />
          ))}
        </Tabs.List>
      </Tabs>
      <ClientSetup client={client} mcpUrl={mcpUrl} />
      <ol className="text-muted-foreground list-inside list-decimal space-y-1 text-sm">
        <li>Your client opens Langfuse in the browser. Sign in as usual.</li>
        <li>
          Pick the project the app may use, and whether it may only read or also
          write.
        </li>
        <li>
          The app appears under Connected apps, where you can disconnect it at
          any time.
        </li>
      </ol>
    </div>
  );
}

function ClientSetup({
  client,
  mcpUrl,
}: {
  client: McpClientId;
  mcpUrl: string;
}) {
  switch (client) {
    case "claude-code":
      return (
        <Step
          intro="Add the server, then run /mcp in Claude Code, select langfuse and choose Authenticate."
          language="shell"
          code={`claude mcp add --transport http langfuse ${mcpUrl}`}
        />
      );
    case "cursor":
      return (
        <Step
          intro="Add the server to ~/.cursor/mcp.json (or .cursor/mcp.json in a repository). Then open Cursor Settings → MCP and click Connect next to langfuse."
          language="json"
          code={JSON.stringify(
            { mcpServers: { langfuse: { url: mcpUrl } } },
            null,
            2,
          )}
        />
      );
    case "vscode":
      return (
        <Step
          intro="Add the server to .vscode/mcp.json, then start it from the MCP servers view. VS Code asks you to sign in."
          language="json"
          code={JSON.stringify(
            { servers: { langfuse: { type: "http", url: mcpUrl } } },
            null,
            2,
          )}
        />
      );
    case "hosted":
      return (
        <Step
          intro="In Claude, open Settings → Connectors → Add custom connector. In ChatGPT, turn on developer mode and create a connector. Paste this URL; no client ID or secret is needed. Hosted clients can only reach Langfuse instances that are reachable from the internet."
          language="shell"
          code={mcpUrl}
        />
      );
    case "other":
      return (
        <Step
          intro="Any MCP client that supports OAuth only needs this URL. It discovers Langfuse's sign-in, registers itself and opens your browser. Clients without OAuth support can still use a project API key."
          language="shell"
          code={mcpUrl}
        />
      );
  }
}

function Step({
  intro,
  language,
  code,
}: {
  intro: string;
  language: "shell" | "json";
  code: string;
}) {
  return (
    <div className="flex flex-col gap-2">
      <p className="text-primary text-sm">{intro}</p>
      <CodeBlock language={language} value={code} />
    </div>
  );
}
