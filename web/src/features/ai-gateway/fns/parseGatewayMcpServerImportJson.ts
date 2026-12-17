/* oxlint-disable logical-assignment-operators -- baseline before rule enablement */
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
const MCP_REMOTE_TOKEN_PATTERN = /(?:^|[/\\])mcp-remote(?:@[^\s]+)?$/i;
const URL_SCHEME_PATTERN = /^[a-z][a-z0-9+.-]*:\/\//i;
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
  args: z.array(z.unknown()).optional().catch(undefined),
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
    RecordSchema.safeParse(root.data.servers).data ??
    RecordSchema.safeParse(root.data.context_servers).data;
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
    const directUrl = [config.url, config.serverUrl, config.httpUrl]
      .find((value) => typeof value === "string" && value.trim().length > 0)
      ?.trim();
    const bridge = directUrl ? null : unwrapMcpRemote(config);
    const rawUrl = directUrl ?? bridge?.url;

    if (transport === "sse" || bridge?.isSseOnly) {
      firstError =
        firstError ??
        `Only remote Streamable HTTP servers can go through the gateway. ${label} uses legacy SSE transport.`;
      continue;
    }
    if (
      (!bridge && transport && !REMOTE_TRANSPORTS.has(transport)) ||
      !rawUrl
    ) {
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

    const mergedHeaders = bridge
      ? { ...(config.headers ?? {}), ...bridge.headers }
      : config.headers;

    return buildImportResult(
      name,
      parsedUrl.data,
      mergedHeaders,
      entries.length - 1,
      bridge !== null,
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
  fromMcpRemote: boolean,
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
  } else if (fromMcpRemote) {
    notes.push(
      "Imported from an mcp-remote config. If this server requires sign-in, switch Authentication to OAuth.",
    );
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

function unwrapMcpRemote(config: z.infer<typeof ServerEntrySchema>) {
  const stringArgs = (config.args ?? []).filter(
    (arg): arg is string => typeof arg === "string",
  );
  const command = config.command?.trim() ?? "";
  let startIndex = -1;
  if (MCP_REMOTE_TOKEN_PATTERN.test(command)) {
    startIndex = 0;
  } else {
    const idx = stringArgs.findIndex((arg) =>
      MCP_REMOTE_TOKEN_PATTERN.test(arg.trim()),
    );
    if (idx >= 0) startIndex = idx + 1;
  }
  if (startIndex < 0) return null;

  let url: string | undefined;
  let isSseOnly = false;
  const headers: Record<string, string> = {};

  for (let i = startIndex; i < stringArgs.length; i += 1) {
    const arg = stringArgs[i]!.trim();
    if (arg === "--header" && i + 1 < stringArgs.length) {
      addHeaderArg(headers, stringArgs[i + 1]!);
      i += 1;
    } else if (arg.startsWith("--header=")) {
      addHeaderArg(headers, arg.slice("--header=".length));
    } else if (arg === "--transport" && i + 1 < stringArgs.length) {
      if (stringArgs[i + 1]!.trim().toLowerCase() === "sse-only") {
        isSseOnly = true;
      }
      i += 1;
    } else if (arg.startsWith("--transport=")) {
      if (
        arg.slice("--transport=".length).trim().toLowerCase() === "sse-only"
      ) {
        isSseOnly = true;
      }
    } else if (!arg.startsWith("-") && !url && URL_SCHEME_PATTERN.test(arg)) {
      url = arg;
    }
  }

  return { url, isSseOnly, headers };
}

function addHeaderArg(headers: Record<string, string>, raw: string) {
  const colonIndex = raw.indexOf(":");
  if (colonIndex <= 0) return;
  const name = raw.slice(0, colonIndex).trim();
  const value = raw.slice(colonIndex + 1).trim();
  if (name.length > 0 && value.length > 0) {
    headers[name] = value;
  }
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
