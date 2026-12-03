import { EventType } from "@ag-ui/core";
import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import {
  getToolUiResourceUri,
  isToolVisibilityAppOnly,
} from "@modelcontextprotocol/ext-apps/app-bridge";
import { type PrismaClient } from "@langfuse/shared/src/db";
import {
  ForbiddenError,
  LangfuseNotFoundError,
  TooManyRequestsError,
} from "@langfuse/shared";
import {
  IN_APP_AGENT_MCP_APP_RESULT_EVENT_NAME,
  parseInAppAgentMcpAppResultEvent,
  type AgUiEvent,
  type InAppAgentMcpAppResult,
  type InAppAgentMcpAppServer,
} from "@langfuse/shared/in-app-agent";
import { logger, redis } from "@langfuse/shared/src/server";
import {
  createApiKey,
  deleteInAppAgentMcpApiKeyFromDb,
} from "@langfuse/shared/src/server/auth/apiKeys";
import {
  OrganizationId,
  ProjectId,
  SystemRoleId,
  UserId,
} from "@langfuse/shared/rbac";
import { env } from "@/src/env.mjs";

/**
 * Server side of the drawer's MCP Apps host.
 *
 * The worker persists every MCP App call as a render-only CUSTOM event
 * (`langfuse_mcp_app_result`). The drawer lists those for a conversation, then
 * for each one reads the `ui://` resource and proxies the view's tool calls
 * through here. Both go to the app's own MCP server as the signed-in user,
 * with a short-lived in-app-agent API key: such keys can call read-only tools
 * only, so a view can never mutate anything the user did not approve.
 */

const IN_APP_AGENT_MCP_APPS_USER_AGENT = "langfuse-in-app-agent-mcp-apps";
const PROXY_KEY_NAME = "In-app agent MCP Apps proxy";
const PROXY_KEY_TTL_MS = 2 * 60_000;
const PROXY_TIMEOUT_MS = 60_000;
const DEFAULT_RETRY_AFTER_SECONDS = 10;

/**
 * The app's MCP server rejected a proxied request with 429. The message
 * embeds the drawer's `rate_limited` shape, which its error parser reads.
 */
export class McpAppRateLimitedError extends TooManyRequestsError {
  constructor(public readonly retryAfterSeconds: number) {
    super(
      `The app's MCP server is rate limited: ${JSON.stringify({
        code: "rate_limited",
        details: { retryAfterSeconds },
      })}`,
    );
  }
}

export function isInAppAgentMcpAppsEnabled() {
  return env.LANGFUSE_IN_APP_AGENT_MCP_APPS_ENABLED === "true";
}

function assertMcpAppsEnabled() {
  if (!isInAppAgentMcpAppsEnabled()) {
    throw new ForbiddenError("MCP Apps are not enabled for Halo");
  }
}

/** The MCP App calls persisted for a conversation, in transcript order. */
export async function listConversationMcpApps(params: {
  prisma: PrismaClient;
  projectId: string;
  conversationId: string;
}): Promise<InAppAgentMcpAppResult[]> {
  if (!isInAppAgentMcpAppsEnabled()) {
    return [];
  }

  const rows = await params.prisma.inAppAgentEvent.findMany({
    where: {
      projectId: params.projectId,
      conversationId: params.conversationId,
      type: EventType.CUSTOM,
      event: { path: ["name"], equals: IN_APP_AGENT_MCP_APP_RESULT_EVENT_NAME },
    },
    orderBy: { sequenceNumber: "asc" },
    select: { event: true },
  });

  return rows.flatMap(({ event }) => {
    const app = parseInAppAgentMcpAppResultEvent(event as unknown as AgUiEvent);
    return app ? [app] : [];
  });
}

async function getConversationMcpApp(params: {
  prisma: PrismaClient;
  projectId: string;
  conversationId: string;
  toolCallId: string;
}) {
  const row = await params.prisma.inAppAgentEvent.findFirst({
    where: {
      projectId: params.projectId,
      conversationId: params.conversationId,
      type: EventType.CUSTOM,
      AND: [
        {
          event: {
            path: ["name"],
            equals: IN_APP_AGENT_MCP_APP_RESULT_EVENT_NAME,
          },
        },
        { event: { path: ["toolCallId"], equals: params.toolCallId } },
      ],
    },
    select: { event: true },
  });
  const app = row
    ? parseInAppAgentMcpAppResultEvent(row.event as unknown as AgUiEvent)
    : undefined;

  if (!app) {
    throw new LangfuseNotFoundError("MCP App call not found");
  }

  return app;
}

/** The Langfuse MCP endpoint of this deployment, as the worker derives it. */
function getLangfuseMcpUrl() {
  const configuredUrl = env.NEXTAUTH_URL;
  if (!configuredUrl) {
    throw new Error("NEXTAUTH_URL is required to proxy MCP Apps");
  }

  const url = new URL(configuredUrl.replace(/\/api\/auth\/?$/, ""));
  url.pathname = `${url.pathname.replace(/\/$/, "")}/api/public/mcp`;
  url.search = "";
  url.hash = "";
  return url;
}

type McpAppUser = {
  prisma: PrismaClient;
  projectId: string;
  userId: string;
};

/**
 * Runs `fn` with an MCP client connected to the app's server as the user.
 * Only the Langfuse server is supported; its key is minted per request and
 * deleted afterwards.
 */
async function withMcpAppServerClient<T>(
  server: InAppAgentMcpAppServer,
  user: McpAppUser,
  fn: (client: Client) => Promise<T>,
): Promise<T> {
  if (server !== "langfuse") {
    throw new ForbiddenError(`MCP App server ${server} is not supported`);
  }

  const project = await user.prisma.project.findFirst({
    where: { id: user.projectId, deletedAt: null },
    select: { orgId: true },
  });
  if (!project) {
    throw new LangfuseNotFoundError("Project not found");
  }

  const key = await createApiKey(user.prisma, {
    tenant: OrganizationId(project.orgId),
    scope: ProjectId(user.projectId),
    role: SystemRoleId("LEGACY_PROJECT_API_KEY"),
    createdBy: UserId(user.userId),
    name: PROXY_KEY_NAME,
    expiresAt: new Date(Date.now() + PROXY_KEY_TTL_MS),
    isInAppAgentKey: true,
  });

  // The transport turns HTTP errors into messages without the status, so a
  // 429 is noted here and reported as such.
  let rateLimitedForSeconds: number | undefined;
  const fetchNotingRateLimits: typeof fetch = async (input, init) => {
    const response = await fetch(input, init);
    if (response.status === 429) {
      const retryAfter = Number(response.headers.get("retry-after"));
      rateLimitedForSeconds =
        Number.isFinite(retryAfter) && retryAfter > 0
          ? Math.ceil(retryAfter)
          : DEFAULT_RETRY_AFTER_SECONDS;
    }
    return response;
  };

  const client = new Client({
    name: IN_APP_AGENT_MCP_APPS_USER_AGENT,
    version: "0.1.0",
  });

  try {
    await client.connect(
      new StreamableHTTPClientTransport(getLangfuseMcpUrl(), {
        fetch: fetchNotingRateLimits,
        requestInit: {
          headers: {
            Authorization: `Basic ${Buffer.from(
              `${key.publicKey}:${key.secretKey}`,
            ).toString("base64")}`,
            "User-Agent": IN_APP_AGENT_MCP_APPS_USER_AGENT,
          },
        },
      }),
    );
    return await fn(client);
  } catch (error) {
    if (rateLimitedForSeconds !== undefined) {
      throw new McpAppRateLimitedError(rateLimitedForSeconds);
    }
    throw error;
  } finally {
    await client.close().catch(() => undefined);
    await deleteInAppAgentMcpApiKeyFromDb({
      prisma: user.prisma,
      id: key.id,
      projectId: user.projectId,
      redis,
    }).catch((error: unknown) => {
      // The key expires on its own within PROXY_KEY_TTL_MS.
      logger.warn("Failed to delete MCP Apps proxy API key", {
        error,
        projectId: user.projectId,
      });
    });
  }
}

export type InAppAgentMcpAppResource = {
  uri: string;
  mimeType: string | undefined;
  html: string;
  /** The content's `_meta` (`ui.csp`, `ui.permissions`, `ui.prefersBorder`). */
  meta: Record<string, unknown> | undefined;
};

function readResourceText(content: { text?: unknown; blob?: unknown }) {
  if (typeof content.text === "string") {
    return content.text;
  }
  if (typeof content.blob === "string") {
    return Buffer.from(content.blob, "base64").toString("utf8");
  }
  return "";
}

const RESOURCE_CACHE_TTL_MS = 5 * 60_000;
const RESOURCE_CACHE_MAX_ENTRIES = 200;

/**
 * `ui://` resources are static per server deploy, so reads are cached per
 * process for a few minutes, keyed by project, server and URI. Concurrent
 * reads share one request. Each read costs several MCP requests (initialize,
 * the stream, the read) against the server's rate limit. Held on
 * `globalThis`, as `next dev` gives each route its own module instances.
 */
type ResourceCache = Map<
  string,
  { expiresAt: number; resource: Promise<InAppAgentMcpAppResource> }
>;
const cacheHolder = globalThis as {
  __langfuseMcpAppResourceCache?: ResourceCache;
};
const resourceCache: ResourceCache =
  cacheHolder.__langfuseMcpAppResourceCache ?? new Map();
cacheHolder.__langfuseMcpAppResourceCache = resourceCache;

function readResourceCached(
  key: string,
  read: () => Promise<InAppAgentMcpAppResource>,
  fresh: boolean,
) {
  const now = Date.now();
  const cached = resourceCache.get(key);
  if (!fresh && cached && cached.expiresAt > now) {
    return cached.resource;
  }

  const resource = read();
  resourceCache.delete(key);
  if (resourceCache.size >= RESOURCE_CACHE_MAX_ENTRIES) {
    // Oldest first: Map keeps insertion order.
    const oldest = resourceCache.keys().next().value;
    if (oldest !== undefined) {
      resourceCache.delete(oldest);
    }
  }
  resourceCache.set(key, {
    expiresAt: now + RESOURCE_CACHE_TTL_MS,
    resource,
  });
  resource.catch(() => {
    if (resourceCache.get(key)?.resource === resource) {
      resourceCache.delete(key);
    }
  });
  return resource;
}

/**
 * Reads the `ui://` resource of a persisted MCP App call. `fresh` skips the
 * cache (and refills it): under `next dev` the widget page's HTML is valid
 * for one load only, so each view needs a new copy.
 */
export async function readMcpAppResource(
  params: McpAppUser & {
    conversationId: string;
    toolCallId: string;
    fresh?: boolean;
  },
): Promise<InAppAgentMcpAppResource> {
  assertMcpAppsEnabled();
  const app = await getConversationMcpApp(params);

  return readResourceCached(
    JSON.stringify([params.projectId, app.server, app.resourceUri]),
    () =>
      withMcpAppServerClient(app.server, params, async (client) => {
        const { contents } = await client.readResource(
          { uri: app.resourceUri },
          { timeout: PROXY_TIMEOUT_MS },
        );
        const content = contents.find((entry) => entry.uri === app.resourceUri);
        if (!content) {
          throw new LangfuseNotFoundError(`${app.resourceUri} has no content`);
        }

        return {
          uri: content.uri,
          mimeType: content.mimeType,
          html: readResourceText(content),
          meta: content._meta,
        };
      }),
    params.fresh === true,
  );
}

/**
 * Proxies a tool call a view made (`tools/call` over the bridge). A view may
 * call the tool it was rendered for, other tools that render with the same
 * resource, and tools only apps can see. Only read-only tools are allowed:
 * mutating calls would bypass Halo's approval flow. The in-app-agent key
 * enforces the same on the server.
 */
export async function callMcpAppTool(
  params: McpAppUser & {
    conversationId: string;
    toolCallId: string;
    name: string;
    arguments: Record<string, unknown> | undefined;
  },
) {
  assertMcpAppsEnabled();
  const app = await getConversationMcpApp(params);

  try {
    return await proxyMcpAppToolCall(app, params);
  } catch (error) {
    // A view handles a failed tool call; a 429 is one it can retry.
    if (error instanceof McpAppRateLimitedError) {
      return {
        isError: true,
        content: [{ type: "text" as const, text: error.message }],
      };
    }
    throw error;
  }
}

async function proxyMcpAppToolCall(
  app: InAppAgentMcpAppResult,
  params: McpAppUser & {
    name: string;
    arguments: Record<string, unknown> | undefined;
  },
) {
  return withMcpAppServerClient(app.server, params, async (client) => {
    const { tools } = await client.listTools();
    const tool = tools.find((candidate) => candidate.name === params.name);
    const isAppTool =
      tool !== undefined &&
      (tool.name === app.serverToolName ||
        getToolUiResourceUri(tool) === app.resourceUri ||
        isToolVisibilityAppOnly(tool));

    if (!tool || !isAppTool) {
      throw new ForbiddenError(
        `The app may not call ${params.name}: it is not one of its tools`,
      );
    }
    if (tool.annotations?.readOnlyHint !== true) {
      throw new ForbiddenError(
        `The app may not call ${params.name}: only read-only tools are allowed`,
      );
    }

    return client.callTool(
      { name: params.name, arguments: params.arguments ?? {} },
      { timeout: PROXY_TIMEOUT_MS },
    );
  });
}
