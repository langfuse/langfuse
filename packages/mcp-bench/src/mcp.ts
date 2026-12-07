import { createHash } from "node:crypto";
import { basicAuth, type ProjectKeys } from "./config/targets.ts";

export interface McpTool {
  name: string;
  description?: string;
  inputSchema?: unknown;
}

export function mcpUrl(baseUrl: string): string {
  return `${baseUrl}/api/public/mcp`;
}

/** Parse a Streamable HTTP response that is either JSON or an SSE stream. */
async function readJsonRpc(res: Response): Promise<any> {
  const text = await res.text();
  if (!res.ok) throw new Error(`MCP ${res.status}: ${text.slice(0, 300)}`);
  if ((res.headers.get("content-type") ?? "").includes("text/event-stream")) {
    const data = text
      .split("\n")
      .filter((l) => l.startsWith("data:"))
      .map((l) => l.slice(5).trim())
      .filter(Boolean);
    return JSON.parse(data.at(-1) ?? "{}");
  }
  return text ? JSON.parse(text) : {};
}

/**
 * Minimal MCP client for health checks: initialize + tools/list. The agents
 * under test talk to the server themselves; this only fingerprints it.
 */
export async function listMcpTools(
  baseUrl: string,
  keys: ProjectKeys,
): Promise<McpTool[]> {
  const headers: Record<string, string> = {
    Authorization: basicAuth(keys),
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
  };
  const post = async (body: unknown, sessionId?: string) =>
    fetch(mcpUrl(baseUrl), {
      method: "POST",
      headers: sessionId
        ? { ...headers, "mcp-session-id": sessionId }
        : headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
  const initRes = await post({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "mcp-bench", version: "1" },
    },
  });
  const sessionId = initRes.headers.get("mcp-session-id") ?? undefined;
  const init = await readJsonRpc(initRes);
  if (init.error)
    throw new Error(`MCP initialize failed: ${JSON.stringify(init.error)}`);
  await post(
    { jsonrpc: "2.0", method: "notifications/initialized" },
    sessionId,
  ).then((r) => r.text());
  const tools: McpTool[] = [];
  let cursor: string | undefined;
  for (let id = 2; id < 50; id++) {
    const res = await readJsonRpc(
      await post(
        {
          jsonrpc: "2.0",
          id,
          method: "tools/list",
          params: cursor ? { cursor } : {},
        },
        sessionId,
      ),
    );
    if (res.error)
      throw new Error(`MCP tools/list failed: ${JSON.stringify(res.error)}`);
    tools.push(...(res.result?.tools ?? []));
    cursor = res.result?.nextCursor;
    if (!cursor) break;
  }
  return tools;
}

/** Stable fingerprint of the tool surface (names, descriptions, schemas). */
export function toolsHash(tools: McpTool[]): string {
  const canonical = [...tools]
    .sort((a, b) => (a.name < b.name ? -1 : 1))
    .map((t) =>
      JSON.stringify([t.name, t.description ?? "", t.inputSchema ?? null]),
    );
  return createHash("sha256")
    .update(canonical.join("\n"))
    .digest("hex")
    .slice(0, 16);
}
