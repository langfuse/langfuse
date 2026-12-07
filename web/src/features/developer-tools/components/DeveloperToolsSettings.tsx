import Header from "@/src/components/layouts/header";
import { Button } from "@/src/components/ui/button";
import { Card } from "@/src/components/ui/card";
import { Codeblock as CodeBlock } from "@/src/components/design-system/Codeblock/Codeblock";
import Link from "next/link";
import { Bot, SquareTerminal, Sparkles } from "@langfuse/icons";
import { ConnectMcpClientInstructions } from "@/src/features/oauth/components/settings/ConnectMcpClientInstructions";
import { api } from "@/src/utils/api";

const DocsButton = ({ href }: { href: string }) => (
  <Button asChild variant="ghost">
    <Link href={href} target="_blank">
      Documentation ↗
    </Link>
  </Button>
);

const ManageApiKeysButton = ({ projectId }: { projectId: string }) => (
  <Button asChild variant="secondary">
    <Link href={`/project/${projectId}/settings/api-keys`}>
      Manage API keys
    </Link>
  </Button>
);

export function DeveloperToolsSettings({ projectId }: { projectId: string }) {
  return (
    <div>
      <Header title="MCP & CLI" />
      <p className="text-muted-foreground mb-6 text-sm">
        Bring Langfuse into your terminal and AI coding agents. These tools let
        you and your agents read and write Langfuse data—traces, prompts,
        datasets, scores, and more—without leaving your development environment.
      </p>
      <div className="space-y-6">
        <Card className="p-4">
          <div className="mb-3 flex items-center gap-2">
            <Sparkles size="lg" color="foreground" />
            <span className="font-bold">Agent Skill</span>
          </div>
          <p className="text-primary mb-4 text-sm">
            The Langfuse Agent Skill is an open-source skill following
            Anthropic&apos;s Agent Skills standard. It equips AI coding agents
            (Claude Code, Cursor, Windsurf) with native Langfuse capabilities
            and conditions them to follow best practices, so agents produce
            better results when it is installed.
          </p>
          <CodeBlock
            language="shell"
            // eslint-disable-next-line react/jsx-curly-brace-presence
            value={`npx skills add langfuse/skills --skill "langfuse"`}
          />
          <div className="mt-4 flex items-center gap-2">
            <DocsButton href="https://langfuse.com/docs/api-and-data-platform/features/agent-skill" />
          </div>
        </Card>

        <McpServerCard projectId={projectId} />

        <Card className="p-4">
          <div className="mb-3 flex items-center gap-2">
            <SquareTerminal size="lg" color="foreground" />
            <span className="font-bold">CLI</span>
          </div>
          <p className="text-primary mb-4 text-sm">
            The Langfuse CLI provides terminal access to the full Langfuse API.
            It wraps every API endpoint, so you can manage traces, prompts,
            datasets, scores, and sessions directly from your shell or scripts.
            It uses the same API key pair as the Langfuse SDKs.
          </p>
          <CodeBlock
            language="shell"
            value={`export LANGFUSE_PUBLIC_KEY="pk-lf-..."
export LANGFUSE_SECRET_KEY="sk-lf-..."

npx langfuse-cli api <resource> <action>`}
          />
          <div className="mt-4 flex items-center gap-2">
            <ManageApiKeysButton projectId={projectId} />
            <DocsButton href="https://langfuse.com/docs/api-and-data-platform/features/cli" />
          </div>
        </Card>
      </div>
    </div>
  );
}

function McpServerCard({ projectId }: { projectId: string }) {
  const oauthServer = api.oauth.serverInfo.useQuery(undefined, {
    staleTime: Infinity,
  });
  const apiKeyCommand = `claude mcp add --transport http langfuse \\
  ${oauthServer.data?.enabled ? oauthServer.data.mcpUrl : "https://cloud.langfuse.com/api/public/mcp"} \\
  --header "Authorization: Basic {your-base64-token}"`;

  return (
    <Card className="p-4">
      <div className="mb-3 flex items-center gap-2">
        <Bot size="lg" color="foreground" />
        <span className="font-bold">MCP Server</span>
      </div>
      {oauthServer.data?.enabled ? (
        <>
          <p className="text-primary mb-4 text-sm">
            The Langfuse MCP server lets AI assistants and agents interact with
            your Langfuse data programmatically via the Model Context Protocol.
            Sign in with your Langfuse account: no API key to copy, you choose
            the project and whether the client may write, and you can disconnect
            it at any time.
          </p>
          <ConnectMcpClientInstructions mcpUrl={oauthServer.data.mcpUrl} />
          <div className="mt-4 flex items-center gap-2">
            <Button asChild variant="secondary">
              <Link href={`/project/${projectId}/settings/connected-apps`}>
                Manage connected apps
              </Link>
            </Button>
            <DocsButton href="https://langfuse.com/docs/api-and-data-platform/features/mcp-server" />
          </div>
          <p className="text-primary mt-6 mb-2 text-sm font-bold">
            Clients without OAuth support
          </p>
          <p className="text-muted-foreground mb-2 text-sm">
            Authenticate with a project-scoped API key pair instead.
          </p>
          <CodeBlock language="shell" value={apiKeyCommand} />
          <div className="mt-4 flex items-center gap-2">
            <ManageApiKeysButton projectId={projectId} />
          </div>
        </>
      ) : (
        <>
          <p className="text-primary mb-4 text-sm">
            The Langfuse MCP server lets AI assistants and agents interact with
            your Langfuse data programmatically via the Model Context Protocol.
            It supports both read and write operations, and you can restrict it
            to read-only access with an allowlist. Authenticate with a
            project-scoped API key pair.
          </p>
          <CodeBlock language="shell" value={apiKeyCommand} />
          <div className="mt-4 flex items-center gap-2">
            <ManageApiKeysButton projectId={projectId} />
            <DocsButton href="https://langfuse.com/docs/api-and-data-platform/features/mcp-server" />
          </div>
        </>
      )}
    </Card>
  );
}
