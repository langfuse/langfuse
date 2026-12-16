import { z } from "zod/v4";

import {
  GATEWAY_MCP_DEFAULT_AUTH_HEADER_NAME,
  GATEWAY_MCP_DEFAULT_AUTH_HEADER_PREFIX,
  GATEWAY_MCP_SERVER_NAME_MAX_LENGTH,
} from "@/src/features/ai-gateway/constants/gatewayMcpServers";
import { getGatewayMcpServerNameError } from "@/src/features/ai-gateway/fns/getGatewayMcpServerNameError";
import {
  buildDefaultGatewayMcpServerFormValues,
  type GatewayMcpServerFormValues,
} from "@/src/features/ai-gateway/hooks/useGatewayMcpServerForm";
import {
  GatewayMcpAuthHeaderNameSchema,
  GatewayMcpServerUrlSchema,
} from "@/src/features/ai-gateway/types/gatewayMcpServer";

const REMOTE_TRANSPORTS = new Set([
  "http",
  "streamable-http",
  "streamable_http",
  "streamablehttp",
  "remote",
]);
const PLACEHOLDER_PATTERN = /\$\{[^}]+\}/;
const BEARER_PREFIX_PATTERN = /^bearer(?:\s+(.*))?$/i;
const DEFAULT_HEADER_LOWER = GATEWAY_MCP_DEFAULT_AUTH_HEADER_NAME.toLowerCase();

const RecordSchema = z.record(z.string(), z.unknown());
const OptionalString = z.string().optional().catch(undefined);
const ServerEntrySchema = z.object({
  type: OptionalString,
  transport: OptionalString,
  url: OptionalString,
  serverUrl: OptionalString,
  httpUrl: OptionalString,
  command: OptionalString,
  headers: RecordSchema.optional().catch(undefined),
});

export type ParseGatewayMcpServerImportJsonResult =
  | {
      ok: true;
      values: GatewayMcpServerFormValues;
      summary: string;
      setupNote?: string;
    }
  | {
      ok: false;
      error: string;
    };

/** Parses a client `mcpServers` / `servers` JSON config into create-form values for the first remote HTTP server. */
export function parseGatewayMcpServerImportJson(
  rawJson: string,
): ParseGatewayMcpServerImportJsonResult {
  if (rawJson.trim().length === 0) {
    return { ok: false, error: "Paste an MCP server JSON configuration." };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (error) {
    const detail = error instanceof Error ? error.message : "Syntax error";
    return { ok: false, error: `Invalid JSON: ${detail}` };
  }

  const root = RecordSchema.safeParse(parsed);
  if (!root.success) {
    return {
      ok: false,
      error:
        'Expected a JSON object with an "mcpServers" or "servers" configuration.',
    };
  }

  const nestedMap =
    RecordSchema.safeParse(root.data.mcpServers).data ??
    RecordSchema.safeParse(root.data.servers).data;
  const singleEntry = !nestedMap
    ? ServerEntrySchema.safeParse(root.data).data
    : undefined;
  const isSingleServer = Boolean(
    singleEntry &&
    (singleEntry.url ??
      singleEntry.serverUrl ??
      singleEntry.httpUrl ??
      singleEntry.command ??
      singleEntry.type ??
      singleEntry.transport),
  );
  const entries: Array<
    readonly [string | null, z.infer<typeof ServerEntrySchema>]
  > =
    isSingleServer && singleEntry
      ? [[null, singleEntry]]
      : Object.entries(nestedMap ?? root.data).flatMap(([name, value]) => {
          const entry = ServerEntrySchema.safeParse(value);
          return entry.success ? [[name, entry.data] as const] : [];
        });
  if (entries.length === 0) {
    return {
      ok: false,
      error: 'No server found. Expected an object under "mcpServers".',
    };
  }

  let firstError: string | null = null;
  for (const [name, config] of entries) {
    const label = name ? `"${name}"` : "This server";
    const transport = (config.type ?? config.transport)?.trim().toLowerCase();
    const rawUrl = [config.url, config.serverUrl, config.httpUrl]
      .find((value) => typeof value === "string" && value.trim().length > 0)
      ?.trim();

    if (transport === "sse") {
      firstError =
        firstError ??
        `Only remote Streamable HTTP servers can go through the gateway. ${label} uses legacy SSE transport.`;
      continue;
    }
    if ((transport && !REMOTE_TRANSPORTS.has(transport)) || !rawUrl) {
      firstError =
        firstError ??
        `Only remote Streamable HTTP servers can go through the gateway. ${label} runs a local command (stdio).`;
      continue;
    }

    const parsedUrl = GatewayMcpServerUrlSchema.safeParse(rawUrl);
    if (!parsedUrl.success) {
      firstError =
        firstError ??
        parsedUrl.error.issues[0]?.message ??
        "Enter a valid http:// or https:// server URL.";
      continue;
    }

    return buildImportResult(
      name,
      parsedUrl.data,
      config.headers,
      entries.length - 1,
    );
  }

  return {
    ok: false,
    error:
      firstError ?? 'No server found. Expected an object under "mcpServers".',
  };
}

function buildImportResult(
  sourceName: string | null,
  url: string,
  rawHeaders: Record<string, unknown> | undefined,
  skippedCount: number,
): Extract<ParseGatewayMcpServerImportJsonResult, { ok: true }> {
  const notes: string[] = [];
  const urlPlaceholder = PLACEHOLDER_PATTERN.exec(url);
  if (urlPlaceholder) {
    notes.push(
      `The Server URL uses a placeholder (${urlPlaceholder[0]}). Replace it with the actual value before creating the server.`,
    );
  }

  const headers = Object.entries(rawHeaders ?? {}).flatMap(([key, val]) => {
    if (typeof val !== "string") return [];
    const name = key.trim();
    const value = val.trim();
    const valid =
      name.length > 0 &&
      value.length > 0 &&
      GatewayMcpAuthHeaderNameSchema.safeParse(name).success;
    return valid ? [{ name, value }] : [];
  });
  const selected =
    headers.find((h) => h.name.toLowerCase() === DEFAULT_HEADER_LOWER) ??
    headers[0];

  const values: GatewayMcpServerFormValues = {
    ...buildDefaultGatewayMcpServerFormValues(),
    name: sourceName ? normalizeServerName(sourceName) : "",
    url,
  };

  if (selected) {
    const extra = headers.filter((h) => h !== selected).map((h) => h.name);
    if (extra.length > 0) {
      notes.push(
        `Only one authentication header is supported; skipped: ${extra.join(", ")}.`,
      );
    }

    const bearer =
      selected.name.toLowerCase() === DEFAULT_HEADER_LOWER
        ? BEARER_PREFIX_PATTERN.exec(selected.value)
        : null;
    const headerName = bearer
      ? GATEWAY_MCP_DEFAULT_AUTH_HEADER_NAME
      : selected.name;
    const rawSecret = bearer ? (bearer[1] ?? "").trim() : selected.value;
    const placeholder = PLACEHOLDER_PATTERN.exec(rawSecret);
    if (placeholder) {
      notes.push(
        `The ${headerName} header uses a placeholder (${placeholder[0]}). Enter the actual API key before creating the server.`,
      );
    }

    values.authType = "API_KEY_SHARED";
    values.authHeaderName = headerName;
    values.authHeaderPrefix = bearer
      ? GATEWAY_MCP_DEFAULT_AUTH_HEADER_PREFIX
      : "";
    values.authHeaderValue = placeholder ? "" : rawSecret;
  }

  const serverPart = sourceName
    ? `Imported "${sourceName}" from JSON`
    : "Imported server from JSON";
  const skippedPart = skippedCount > 0 ? ` (${skippedCount} more skipped)` : "";
  const headerPart = selected
    ? ` The ${values.authHeaderName} header became a shared credential.`
    : "";

  return {
    ok: true,
    values,
    summary: `${serverPart}${skippedPart}.${headerPart}`,
    setupNote: notes.length > 0 ? notes.join(" ") : undefined,
  };
}

function normalizeServerName(rawName: string): string {
  const normalized = rawName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+|__+|--+/g, "-")
    .replace(/^[^a-z0-9]+/, "")
    .slice(0, GATEWAY_MCP_SERVER_NAME_MAX_LENGTH)
    .replace(/[-_]+$/, "");

  return getGatewayMcpServerNameError(normalized) === null ? normalized : "";
}
