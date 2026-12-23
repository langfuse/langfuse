# Langfuse MCP Server

Model Context Protocol (MCP) server for Langfuse, enabling AI assistants to interact with Langfuse programmatically.

A complete list of tools can be seen under [mcp.reference.langfuse.com](https://mcp.reference.langfuse.com).

> ⚠️ **API stability**:
> This MCP server is self-describing. Clients should dynamically inspect available tools and schemas rather than assuming a static interface.
> Tool availability and schemas may evolve over time, including the addition, removal, or modification of tools and fields. Clients are expected to tolerate schema changes and refresh capabilities dynamically.

## Quick Start (Local Development)

### Prerequisites

- Langfuse instance running locally
- Project ID and a project-scoped API key's secret key
- Claude Code or another MCP-compatible client

### Steps

1. **Get API Keys**
   - Navigate to `http://localhost:3000/project/{project-id}/settings`
   - Create a project-scoped API key and copy its secret key (`sk-lf-...`)
   - Copy the project ID from the URL or the project settings
   - Organization keys work too; see [Multi-project access](#multi-project-access)

2. **Encode Credentials**

   ```bash
   echo -n "{project-id}:sk-lf-xxx" | base64
   ```

   Output:

   ```
   // Example. Real token will be much longer
   e3Byb2plY3QtaWR9OnNrLWxmLXh4eA==
   ```

3. **Add to Claude Code**

   ```bash
   claude mcp add --transport http langfuse http://localhost:3000/api/public/mcp \
       --header "Authorization: Basic {your-base64-token}"
   ```

4. **Verify prompt access**
   In Claude Code: `List all prompts in the project`

5. **Verify observation access**
   In Claude Code: `List recent Langfuse observations`

## Dashboard widgets

External project keys can author charts and Markdown without a user feature flag. Reads require `dashboards:read`; writes require `dashboards:CUD`. Halo additionally requires its user's authoring access and approval for mutations.

Read `getDashboardWidgetGuide` before authoring. `createDashboardWidget` accepts `{definition: {schemaVersion: 1, kind, config}}`; `updateDashboardWidget` requires the complete definition, `widgetId`, and `expectedRevision` from the last read. `saveDashboardWidget` supports both operations. Classic request bodies are rejected; refresh the tool schema and express a classic chart as a single-query `multiQuery` widget. The guide contains executable Markdown and named formula-only examples, including bounded filtered queries for populations that cannot use a breakdown.

Widget reads adapt classic records without writing them and retain invalid widgets with an error. Check conversion warnings before saving: legacy row limits and sorting can differ. Saving upgrades a classic widget; classic REST PATCH then returns 409. Public REST write schemas are unchanged.

Managed dashboard examples are read-only definitions from the code catalog. Copy their widget definitions into project-owned widgets before creating an editable dashboard. Existing legacy Home cards remain in place until explicitly converted with `convertDashboardPlacement`. Supply the expected placement from `getDashboard` and its explicit legacy `queryVersion` (`v1` or `v2`) for external calls, plus any required model or score selections. The API key does not identify which legacy read path the user sees; Halo infers it from its actual user. The tool replaces the card atomically with separate charts. New preset placements cannot be created through MCP. The curated catalog follows the deployment’s supported data version. On deployments without metrics tools, the guide explains that analytics results cannot be verified through MCP.

## Halo (prototype)

The `halo` toolset (`server/halo/`) lets external clients delegate an investigation to Halo. Halo runs as the API key's user (a user-scoped key's user, else the key's creator), in a conversation that appears in that user's Halo chats; Halo's own keys never see it.

- `askHalo` starts a turn and answers only with a task, read with `tasks/get` and stopped with `tasks/cancel`. Clients that do not declare the MCP tasks extension are not offered it.
- Halo's writes wait for the user's approval in Langfuse: the task stays `working`, with the conversation's URL in its status message. A conversation with always-allow grants or auto mode cannot be continued over MCP.
- The key must hold every action Halo takes without asking (the `approval: "none"` scopes in `IN_APP_AGENT_LANGFUSE_MCP_TOOL_POLICIES`), so a restricted key cannot read more through Halo than it can directly. The user is checked as Halo-only tools check theirs (`requireUserProjectAccess`), and the organization as the Langfuse UI checks it (`getInAppAgentOrganization`).
- MCP turns carry `run_source: mcp` in their trace metadata and count against Halo's usual run limits.

## Task tools

The SDK's `TasksExtension` serves the tasks protocol; `core/tasks.ts` gives it a store. A feature lists its `McpTaskKind`s in `taskKinds`, and the tool that starts the work answers with `await createTaskResult({ context, request, kind, ref })` when that returns a handle, else with its usual result. A task id encodes the kind, the project and the feature's own reference, so the work's durable record is the task's only store; every task request is authorized against the request's API key.

| Task kind       | Tool                   | Reference                     |
| --------------- | ---------------------- | ----------------------------- |
| `halo`          | `askHalo` (tasks only) | The run that started the turn |
| `batcheval`     | `runBatchEvaluation`   | The batch action              |
| `topicsnapshot` | `createTopicSnapshot`  | The snapshot's map id         |

## Architecture

MCP requests are limited to 4.5 MB and 50,000 object members/array elements combined.

Each feature module (`server/<feature>/index.ts`) lists its tools; `MCP_FEATURES` in `server/tools.ts` lists the features the server offers.

### Stateless Design

The Langfuse MCP server uses a **stateless per-request architecture**:

1. **Fresh server instance per request:** Each MCP request creates a new `McpServer` (`createMcpServer`)
2. **Context captured in closures:** Authentication context is captured in handler closures
3. **No session storage:** Server is discarded after request completes
4. **No state between requests:** Each request is independent

This design:

- Eliminates session management complexity
- Prevents state leaks between projects
- Simplifies authentication (project context derived from API key)

`server/transport.ts` serves both protocol eras through the SDK's `createMcpHandler`: 2026-07-28 requests are answered directly (JSON unless a tool streams), 2025-era requests through its stateless legacy fallback, which always responds with SSE (`text/event-stream`).

Resources are served by the SDK: the bundled Langfuse skills through its Skills extension (`langfuseSkills`: `skills/list`, `skills/get`, and `resources/read` on `skill://langfuse/...`), and the MCP App page `ui://langfuse/widget.html` with `registerAppResource`. The transport counts every `resources/read` (`recordResourceRead`) as `langfuse.mcp.resource_read`, tagged by kind, URI and outcome.

### Authentication Flow

```
1. Client sends request with Authorization header
   ↓
2. API endpoint validates BasicAuth (PROJECT_ID:SECRET_KEY) or Bearer (SECRET_KEY)
   ↓
3. Verify the API key's secret key was presented
   ↓
4. Build ServerContext from API key metadata
   ↓
5. Create fresh MCP server with context in closure
   ↓
6. Handle request (context auto-injected to handlers)
   ↓
7. Discard server instance
```

**ServerContext:**

```typescript
{
  projectId: "proj-123",      // Auto-injected from API key; absent for organization keys
  orgId: "org-456",           // Auto-injected from API key
  apiKeyId: "key-789",        // For audit logging
  publicKey: "pk-lf-...",     // For reference
  auth: { principal, policies } // Authorizes each tool call
}
```

### Tool visibility

`tools/list` offers only the tools the key's role may run: each tool's `action` is checked with `authorizeProject`, the check `tools/call` runs. A read-only key lists no write tools. A key bound to no project lists a tool when its role allows the tool in at least one of its projects. Calling a tool the list hid still returns the 403 that names the missing permission.

Each `tools/list` response records two Datadog distributions: `langfuse.mcp.tools_list.tool_count` (tools listed) and `langfuse.mcp.tools_list.response_bytes` (serialized response size, a proxy for the context a client spends loading every definition).

### Multi-project access

Keys bound to no project, such as organization keys, pass a required `projectId` on every project tool call; `listProjects` lists the projects they can access. Each call is authorized on the project it names.

### Tool Names

Tool names are at most 28 characters. Clients prefix each name with the server name (Claude Code sends `mcp__<server>__<tool>`), and some model APIs reject tool names over 64 characters.

### Tool Annotations

Tools include hints for clients about their behavior, set through the `annotations` option of `defineTool`. It takes the MCP spec's `ToolAnnotations` (`title`, `readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`) and publishes them as given:

- **`readOnlyHint: true`**: Safe operations that don't modify data
- **`destructiveHint: true`**: Operations that modify data in ways that are non-revertable. If an operation only creates entities, without updating existing, it can omit this.

Clients like Claude Code can use these annotations to:

- Auto-approve read-only operations
- Require user confirmation for destructive operations

### Audit Logging

All write operations should audit-log entries with before/after snapshots.

Tools that return trace, observation, score or experiment data declare `accessAudit` on `defineTool` and report the returned rows through the handler's `audit` argument (`audit.refs`, `audit.count`). Each successful call is then recorded as an access event (`surface = mcp`, the tool name as route) for orgs that record access events, before the result is returned.

### MCP Apps

`renderWidget` is an [MCP App](https://github.com/modelcontextprotocol/ext-apps): hosts that support the extension (Claude, ChatGPT, …) render its result as an interactive chart next to the tool call. Hosts without support only show the text result.

How a call flows:

1. The model calls `renderWidget` (`server/apps/tools/renderWidget.ts`). The server runs the same query a dashboard tile runs and returns a text summary for the model (`widgetSummary.ts`) plus the widget definition and rows in the result's `_meta.widget`, which hosts keep away from the model.
2. The tool definition points at `ui://langfuse/widget.html` (`ui` option of `defineTool`). The host reads that resource (`server/apps/resources.ts`, registered with `registerAppResource`) and loads it into a sandboxed iframe.
3. The view (`views/widget/WidgetApp.tsx`) connects to the host with the `@modelcontextprotocol/ext-apps` SDK, receives the tool result and renders the dashboard's `WidgetChartCard`.
4. When the host proxies tool calls (`serverTools` capability) and has sent the call's arguments (`toolinput`), a toolbar above the card shows the dashboard's `TimeRangePicker` and a refresh button. Both call `renderWidget` again through the host (`app.callServerTool`) with the original arguments and the chosen window (`timeRange` for a preset, `fromTimestamp`/`toTimestamp` for a calendar range), and render that result in place. Picking another window while a call runs cancels it (an aborted `signal`, which the host is told about). The host sizes the frame to the document, so the view adds height while the picker's popover is open. The model does not see these calls, so the view passes the new text summary to the host with `updateModelContext`, which hosts add to the user's next message.

The view is an ordinary Next.js page, `/mcp-apps/widget` (`src/app/mcp-apps`), built and deployed with the app. The server fetches that page's HTML from itself and returns it as the resource. The host's sandboxed iframe then loads the page's scripts and styles from Langfuse:

- `_meta.ui.csp` declares Langfuse (and `NEXT_PUBLIC_ASSET_PREFIX`, when set) as `resourceDomains` and `connectDomains` (devtools fetch source maps from there); hosts block every other origin.
- The iframe's origin is the host's, so the page's root-relative `/_next/` URLs (in tags and in the inline RSC payload) are rewritten to absolute Langfuse URLs, and an inline script sets Turbopack's chunk base path. Plain `<script>` and stylesheet tags load across origins without CORS; with `NEXT_PUBLIC_ASSET_PREFIX`, Next adds `crossorigin`, so that asset host must send `Access-Control-Allow-Origin: *`.
- Hosts only allow public HTTPS origins in the iframe CSP (Claude drops `http://localhost`), so a local dev server renders an empty widget there. To try it locally, serve the dev server on a public HTTPS hostname (for example a tunnel) and set `NEXTAUTH_URL` to it. `allowedDevOrigins` lets the hosts' sandbox origins load dev assets.

The server declares the `io.modelcontextprotocol/ui` extension. App tools (and their `ui://` resources) are left out of discovery for clients that declare capabilities without it, which only 2026-07-28 clients do on every request. 2025-era clients declare capabilities only in `initialize`, which the stateless endpoint does not keep, so they still see app tools, which answer in text everywhere. The in-app agent never gets them (`apps/index.ts`).

Hosts may cache the resource per conversation, so check view changes in a new one.

A host sends a view its tool result once. A view that starts again in the same frame, such as after a hot update while developing it, gets no result: after 30 seconds without one (or on `tool-cancelled`) it shows Retry. When the host sent no arguments either, Retry posts a request for the chart to the chat (`app.sendMessage`, when the host supports `message`), and the model draws a new one.

---

# Connecting Clients

## Authentication

All clients require BasicAuth authentication using your project ID and a Langfuse secret key, or Bearer authentication using the secret key alone.

### 1. Generate Basic Auth Token

Encode your project ID and secret key (Project ID:Secret Key) to base64:

```bash
echo -n "your-project-id:sk-lf-your-secret-key" | base64
```

This outputs your BasicAuth token (e.g., `eW91ci1w...`).

### 2. Choose Your Langfuse URL

**Langfuse Cloud:**

- **EU Region:** `https://cloud.langfuse.com`
- **US Region:** `https://us.langfuse.com`
- **HIPAA:** `https://hipaa.langfuse.com`

**Self-Hosted:**

- Use your domain with HTTPS: `https://your-domain.com`
- If a reverse proxy forwards a different `Host` header than `NEXTAUTH_URL`,
  either preserve the public host at the proxy or set
  `LANGFUSE_MCP_ALLOWED_HOSTS` to a comma-separated list of exact additional
  hostnames/origins accepted by the MCP endpoint. Wildcard host patterns and
  paths are not supported. To disable Host and Origin validation completely, set
  `LANGFUSE_MCP_ALLOWED_HOSTS=*`. This is not recommended because it disables
  DNS rebinding protection for the MCP endpoint.

**Local Development:**

- `http://localhost:3000`

---

## Claude Code

Register the Langfuse MCP server:

```bash
# Langfuse Cloud (EU)
claude mcp add --transport http langfuse https://cloud.langfuse.com/api/public/mcp \
    --header "Authorization: Basic {your-base64-token}"

# Langfuse Cloud (US)
claude mcp add --transport http langfuse https://us.langfuse.com/api/public/mcp \
    --header "Authorization: Basic {your-base64-token}"

# Self-Hosted (HTTPS required)
claude mcp add --transport http langfuse https://your-domain.com/api/public/mcp \
    --header "Authorization: Basic {your-base64-token}"

# Local Development
claude mcp add --transport http langfuse http://localhost:3000/api/public/mcp \
    --header "Authorization: Basic {your-base64-token}"
```

---

## Cursor

Add to your Cursor MCP settings:

```json
{
  "mcp": {
    "servers": {
      "langfuse": {
        "url": "https://cloud.langfuse.com/api/public/mcp",
        "headers": {
          "Authorization": "Basic {your-base64-token}"
        }
      }
    }
  }
}
```

Replace `https://cloud.langfuse.com` with your Langfuse URL (see [Choose Your Langfuse URL](#2-choose-your-langfuse-url)).
