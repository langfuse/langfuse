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

const SUPPORTED_REMOTE_TRANSPORTS = new Set([
  "http",
  "streamable-http",
  "streamable_http",
  "streamablehttp",
  "remote",
]);

const PLACEHOLDER_PATTERN = /\$\{[^}]+\}/;
const BEARER_PREFIX_PATTERN = /^bearer(?:\s+(.*))?$/i;

export type ParseGatewayMcpServerImportJsonResult =
  | {
      ok: true;
      values: GatewayMcpServerFormValues;
      sourceName: string | null;
      summary: string;
      setupNote?: string;
    }
  | {
      ok: false;
      error: string;
    };

/**
 * Parses an MCP client JSON config (`mcpServers`, VS Code `servers`, a direct
 * server map, or a single server object) and maps the first remote Streamable
 * HTTP server into create-form values.
 */
export function parseGatewayMcpServerImportJson(
  rawJson: string,
): ParseGatewayMcpServerImportJsonResult {
  if (rawJson.trim().length === 0) {
    return {
      ok: false,
      error: "Paste an MCP server JSON configuration.",
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (error) {
    const detail = error instanceof Error ? error.message : "Syntax error";
    return {
      ok: false,
      error: `Invalid JSON: ${detail}`,
    };
  }

  if (!isPlainRecord(parsed)) {
    return {
      ok: false,
      error:
        'Expected a JSON object with an "mcpServers" or "servers" configuration.',
    };
  }

  const entries = extractServerEntries(parsed);
  if (entries.length === 0) {
    return {
      ok: false,
      error: 'No server found. Expected an object under "mcpServers".',
    };
  }

  const candidate = findFirstRemoteServer(entries);
  if (!candidate.ok) {
    return candidate;
  }

  const { sourceName, config, url } = candidate;
  const skippedServerCount = entries.length - 1;
  const defaults = buildDefaultGatewayMcpServerFormValues();
  const auth = extractImportedAuth(config.headers);
  const notes: string[] = [];
  const urlPlaceholderMatch = PLACEHOLDER_PATTERN.exec(url);
  if (urlPlaceholderMatch) {
    notes.push(
      `The Server URL uses a placeholder (${urlPlaceholderMatch[0]}). Replace it with the actual value before creating the server.`,
    );
  }
  notes.push(...auth.notes);

  const values: GatewayMcpServerFormValues = {
    ...defaults,
    name: sourceName ? normalizeImportedServerName(sourceName) : "",
    url,
    authType: auth.authType,
    authHeaderName: auth.authHeaderName,
    authHeaderPrefix: auth.authHeaderPrefix,
    authHeaderValue: auth.authHeaderValue,
  };

  return {
    ok: true,
    values,
    sourceName,
    summary: buildImportSummary({
      sourceName,
      skippedServerCount,
      selectedHeaderName: auth.selectedHeaderName,
    }),
    setupNote: notes.length > 0 ? notes.join(" ") : undefined,
  };
}

function extractServerEntries(
  root: Record<string, unknown>,
): ReadonlyArray<ServerEntry> {
  if (isPlainRecord(root.mcpServers)) {
    return toNamedEntries(root.mcpServers);
  }
  if (isPlainRecord(root.servers)) {
    return toNamedEntries(root.servers);
  }
  if (
    extractUrlString(root) !== null ||
    typeof root.command === "string" ||
    typeof root.type === "string" ||
    typeof root.transport === "string"
  ) {
    return [{ sourceName: null, config: root }];
  }
  return toNamedEntries(root);
}

function toNamedEntries(
  map: Record<string, unknown>,
): ReadonlyArray<ServerEntry> {
  const entries: ServerEntry[] = [];
  for (const [key, value] of Object.entries(map)) {
    if (isPlainRecord(value)) {
      entries.push({ sourceName: key, config: value });
    }
  }
  return entries;
}

function findFirstRemoteServer(
  entries: ReadonlyArray<ServerEntry>,
): RemoteServerCandidateResult {
  let firstSseName: string | null = null;
  let sawSse = false;
  let firstStdioName: string | null = null;
  let firstUrlError: string | null = null;

  for (const entry of entries) {
    const transport = extractTransport(entry.config);
    if (transport === "sse") {
      if (!sawSse) {
        sawSse = true;
        firstSseName = entry.sourceName;
      }
      continue;
    }
    if (transport !== null && !SUPPORTED_REMOTE_TRANSPORTS.has(transport)) {
      if (firstStdioName === null) {
        firstStdioName = entry.sourceName;
      }
      continue;
    }

    const url = extractUrlString(entry.config);
    if (url === null) {
      if (firstStdioName === null) {
        firstStdioName = entry.sourceName;
      }
      continue;
    }

    const parsedUrl = GatewayMcpServerUrlSchema.safeParse(url);
    if (!parsedUrl.success) {
      if (firstUrlError === null) {
        firstUrlError =
          parsedUrl.error.issues[0]?.message ??
          "Enter a valid http:// or https:// server URL.";
      }
      continue;
    }

    return {
      ok: true,
      sourceName: entry.sourceName,
      config: entry.config,
      url: parsedUrl.data,
    };
  }

  if (firstUrlError !== null) {
    return { ok: false, error: firstUrlError };
  }

  if (sawSse) {
    const label = firstSseName ? `"${firstSseName}"` : "This server";
    return {
      ok: false,
      error: `Only remote Streamable HTTP servers can go through the gateway. ${label} uses legacy SSE transport.`,
    };
  }

  const label = firstStdioName ? `"${firstStdioName}"` : "This server";
  return {
    ok: false,
    error: `Only remote Streamable HTTP servers can go through the gateway. ${label} runs a local command (stdio).`,
  };
}

function extractImportedAuth(rawHeaders: unknown): ImportedAuth {
  if (!isPlainRecord(rawHeaders)) {
    return {
      authType: "NONE",
      authHeaderName: GATEWAY_MCP_DEFAULT_AUTH_HEADER_NAME,
      authHeaderPrefix: GATEWAY_MCP_DEFAULT_AUTH_HEADER_PREFIX,
      authHeaderValue: "",
      selectedHeaderName: null,
      notes: [],
    };
  }

  const usableHeaders: Array<{ name: string; value: string }> = [];
  for (const [rawName, rawValue] of Object.entries(rawHeaders)) {
    if (typeof rawValue !== "string") continue;
    const name = rawName.trim();
    const value = rawValue.trim();
    if (name.length === 0 || value.length === 0) continue;
    if (!GatewayMcpAuthHeaderNameSchema.safeParse(name).success) continue;
    usableHeaders.push({ name, value });
  }

  if (usableHeaders.length === 0) {
    return {
      authType: "NONE",
      authHeaderName: GATEWAY_MCP_DEFAULT_AUTH_HEADER_NAME,
      authHeaderPrefix: GATEWAY_MCP_DEFAULT_AUTH_HEADER_PREFIX,
      authHeaderValue: "",
      selectedHeaderName: null,
      notes: [],
    };
  }

  const selected =
    usableHeaders.find(
      (header) =>
        header.name.toLowerCase() ===
        GATEWAY_MCP_DEFAULT_AUTH_HEADER_NAME.toLowerCase(),
    ) ?? usableHeaders[0]!;

  const notes: string[] = [];
  const skippedHeaders = usableHeaders
    .filter((header) => header !== selected)
    .map((header) => header.name);
  if (skippedHeaders.length > 0) {
    notes.push(
      `Only one authentication header is supported; skipped: ${skippedHeaders.join(", ")}.`,
    );
  }

  const splitHeader = splitAuthHeader(selected.name, selected.value);
  const placeholderMatch = PLACEHOLDER_PATTERN.exec(splitHeader.value);
  if (placeholderMatch) {
    notes.push(
      `The ${splitHeader.name} header uses a placeholder (${placeholderMatch[0]}). Enter the actual API key before creating the server.`,
    );
    return {
      authType: "API_KEY_SHARED",
      authHeaderName: splitHeader.name,
      authHeaderPrefix: splitHeader.prefix,
      authHeaderValue: "",
      selectedHeaderName: splitHeader.name,
      notes,
    };
  }

  return {
    authType: "API_KEY_SHARED",
    authHeaderName: splitHeader.name,
    authHeaderPrefix: splitHeader.prefix,
    authHeaderValue: splitHeader.value,
    selectedHeaderName: splitHeader.name,
    notes,
  };
}

function splitAuthHeader(
  name: string,
  value: string,
): { name: string; prefix: string; value: string } {
  const isAuthorization =
    name.toLowerCase() === GATEWAY_MCP_DEFAULT_AUTH_HEADER_NAME.toLowerCase();
  if (isAuthorization) {
    const bearerMatch = BEARER_PREFIX_PATTERN.exec(value);
    if (bearerMatch) {
      return {
        name: GATEWAY_MCP_DEFAULT_AUTH_HEADER_NAME,
        prefix: GATEWAY_MCP_DEFAULT_AUTH_HEADER_PREFIX,
        value: (bearerMatch[1] ?? "").trim(),
      };
    }
  }
  return {
    name,
    prefix: "",
    value,
  };
}

function normalizeImportedServerName(rawName: string): string {
  const normalized = rawName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/_{2,}/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^[^a-z0-9]+/, "")
    .slice(0, GATEWAY_MCP_SERVER_NAME_MAX_LENGTH)
    .replace(/[-_]+$/, "");

  return getGatewayMcpServerNameError(normalized) === null ? normalized : "";
}

function buildImportSummary({
  sourceName,
  skippedServerCount,
  selectedHeaderName,
}: {
  sourceName: string | null;
  skippedServerCount: number;
  selectedHeaderName: string | null;
}): string {
  const serverPart = sourceName
    ? `Imported "${sourceName}" from JSON`
    : "Imported server from JSON";
  const skippedPart =
    skippedServerCount > 0 ? ` (${skippedServerCount} more skipped)` : "";
  const headerPart = selectedHeaderName
    ? ` The ${selectedHeaderName} header became a shared credential.`
    : "";
  return `${serverPart}${skippedPart}.${headerPart}`;
}

function extractUrlString(config: Record<string, unknown>): string | null {
  for (const key of ["url", "serverUrl", "httpUrl"] as const) {
    const value = config[key];
    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
  }
  return null;
}

function extractTransport(config: Record<string, unknown>): string | null {
  let raw: string | null = null;
  if (typeof config.type === "string") {
    raw = config.type;
  } else if (typeof config.transport === "string") {
    raw = config.transport;
  }
  if (raw === null) return null;
  const trimmed = raw.trim().toLowerCase();
  return trimmed.length > 0 ? trimmed : null;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

type ServerEntry = {
  sourceName: string | null;
  config: Record<string, unknown>;
};

type RemoteServerCandidateResult =
  | {
      ok: true;
      sourceName: string | null;
      config: Record<string, unknown>;
      url: string;
    }
  | {
      ok: false;
      error: string;
    };

type ImportedAuth = {
  authType: "NONE" | "API_KEY_SHARED";
  authHeaderName: string;
  authHeaderPrefix: string;
  authHeaderValue: string;
  selectedHeaderName: string | null;
  notes: string[];
};
