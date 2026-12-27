import { AGENT_NAME_KEYS } from "@/src/features/agents/lib/discovery";

const AGENTS_ROUTE = /\/project\/[^/]+\/agents(?:\/.*)?$/;
const REDACTED = "[redacted]";
const PRIVATE_AGENT_FIELD = /^(?:agent|agentName)$|(?:^|\.)agentScope(?:\.|$)/i;
const URL_IN_TEXT = /(?:https?:\/\/|\/(?:project|api\/trpc)\/)[^\s"'<>]+/g;
const PRIVATE_AGENT_METADATA_KEYS = new Set<string>(AGENT_NAME_KEYS);
// Every rule here keys on the word "agent": in a key, a value or a URL. URL
// parsing decodes escapes, so an escaped letter of the word counts as well.
const AGENT_MARK = new RegExp(
  ["agent", "%(?:25)*(?:61|67|65|6e|74)", ...AGENT_NAME_KEYS.map(escaped)].join(
    "|",
  ),
  "i",
);

function escaped(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Whether any key or string the sanitizer reads carries the mark. */
function carriesAgentMark(value: unknown, seen: WeakSet<object>): boolean {
  if (typeof value === "string") return AGENT_MARK.test(value);
  if (
    !value ||
    typeof value !== "object" ||
    value instanceof Date ||
    value instanceof Error ||
    seen.has(value)
  )
    return false;
  seen.add(value);
  if (Array.isArray(value))
    return value.some((item) => carriesAgentMark(item, seen));
  const record = value as Record<string, unknown>;
  return Object.keys(record).some(
    (key) =>
      AGENT_MARK.test(key) ||
      (key !== "$snapshot_data" && carriesAgentMark(record[key], seen)),
  );
}

function containsAgentFilterInput(value: string): boolean {
  return (
    value.includes("agentScope") ||
    value.includes('"agentName"') ||
    AGENT_NAME_KEYS.some((key) => value.includes(key))
  );
}

/** Retain route/procedure shape while removing observed agent identities and filters. */
export function sanitizeAgentsTelemetryUrl(value: string): string {
  return sanitizeUrl(value, 0);
}

function sanitizeUrl(value: string, depth: number): string {
  if (depth > 4 || !/^(?:https?:\/\/|\/)/.test(value)) return value;
  let url: URL;
  try {
    url = new URL(value, "https://telemetry.invalid");
  } catch {
    return value;
  }
  const agentPath = AGENTS_ROUTE.exec(url.pathname);
  const procedures = url.pathname.split("/api/trpc/")[1];
  const scopedRequest =
    procedures &&
    (procedures.split(",").some((name) => name.startsWith("agents.")) ||
      containsAgentFilterInput(url.searchParams.get("input") ?? ""));
  if (agentPath || hasProjectAgentSelection(url) || scopedRequest) {
    if (agentPath) {
      const detail =
        url.searchParams.has("agent") || agentPath[0].split("/").length > 4;
      url.pathname =
        url.pathname.slice(0, agentPath.index) +
        "/project/[projectId]/agents" +
        (detail ? "/[agent]" : "");
    }
    url.search = "";
    url.hash = "";
  } else {
    let changed = false;
    for (const [key, child] of url.searchParams) {
      const sanitized = sanitizeString(child, depth + 1);
      if (sanitized !== child) {
        url.searchParams.set(key, sanitized);
        changed = true;
      }
    }
    if (!changed) return value;
  }
  return value.startsWith("/")
    ? url.pathname + url.search + url.hash
    : url.toString();
}

function sanitizeString(value: string, depth: number): string {
  if (depth > 4) return value;
  if (containsAgentFilterInput(value) && /^\s*[\[{]/.test(value)) {
    try {
      return JSON.stringify(sanitizeAgentsTelemetryPayload(JSON.parse(value)));
    } catch {
      return REDACTED;
    }
  }
  const direct = sanitizeUrl(value, depth);
  if (direct !== value) return direct;
  return value.replace(URL_IN_TEXT, (url) => sanitizeUrl(url, depth + 1));
}

function hasProjectAgentSelection(url: URL): boolean {
  return (
    /^\/project\/[^/]+(?:\/|$)/.test(url.pathname) &&
    (url.searchParams.has("agent") ||
      url.searchParams
        .getAll("filter")
        .some(
          (filter) =>
            /(^|,)agentName;/.test(filter) ||
            AGENT_NAME_KEYS.some((key) => filter.includes(key)),
        ))
  );
}

/** Raw identity in the browser URL cannot be masked by Sentry's DOM recorder. */
export function hasAgentIdentityInUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value, "https://telemetry.invalid");
  } catch {
    return false;
  }
  return (
    hasProjectAgentSelection(url) ||
    (AGENTS_ROUTE.test(url.pathname) &&
      url.pathname.split("/agents/")[1] !== undefined)
  );
}

/** Redacts metadata without dropping errors, status codes, stacks or event names. */
export function sanitizeAgentsTelemetryPayload<T>(value: T): T {
  // Most payloads never mention an agent, replay snapshots of a large page
  // included: those go back as they are, without a copy.
  if (!carriesAgentMark(value, new WeakSet())) return value;
  const seen = new WeakMap<object, unknown>();
  const visit = (child: unknown, agentPage = false): unknown => {
    if (typeof child === "string") return sanitizeString(child, 0);
    if (
      !child ||
      typeof child !== "object" ||
      child instanceof Date ||
      child instanceof Error
    )
      return child;
    const cached = seen.get(child);
    if (cached) return cached;
    if (Array.isArray(child)) {
      const result: unknown[] = [];
      seen.set(child, result);
      result.push(...child.map((item) => visit(item, agentPage)));
      return result;
    }
    const record = child as Record<string, unknown>;
    const privateFilterValue =
      record.column === "agentName" ||
      (record.column === "metadata" &&
        typeof record.key === "string" &&
        PRIVATE_AGENT_METADATA_KEYS.has(record.key));
    const currentUrl = record.$current_url ?? record.href ?? record.url;
    const isAgentPage =
      agentPage ||
      (typeof currentUrl === "string" && hasAgentIdentityInUrl(currentUrl));
    const result = { ...record };
    seen.set(child, result);
    for (const [key, item] of Object.entries(record)) {
      if (key === "$snapshot_data") result[key] = item;
      else if (
        PRIVATE_AGENT_FIELD.test(key) ||
        PRIVATE_AGENT_METADATA_KEYS.has(key) ||
        (key === "value" && privateFilterValue)
      )
        result[key] = REDACTED;
      else if (isAgentPage && /^(?:\$?title|document\.title)$/.test(key))
        result[key] = "Agents | Langfuse";
      else result[key] = visit(item, isAgentPage);
    }
    return result;
  };
  return visit(value) as T;
}

type Persistence = {
  props: Record<string, unknown>;
  register: (properties: Record<string, unknown>) => unknown;
};

/** Attribution is also read by flags and later pages without an event callback. */
export function sanitizeAgentsTelemetryPersistence(client: {
  get_property: (key: string) => unknown;
  register: (properties: Record<string, unknown>) => unknown;
  sessionPersistence?: Persistence;
}): void {
  const keys = [
    "$initial_person_info",
    "$initial_referrer_info",
    "$initial_campaign_params",
    "$client_session_props",
    "$stored_person_properties",
    "$referrer",
    "$initial_referrer",
    "$current_url",
    "$initial_current_url",
  ];
  for (const key of keys) {
    const value = client.get_property(key);
    if (value !== undefined) {
      const sanitized = sanitizeAgentsTelemetryPayload(value);
      if (
        sanitized !== value &&
        JSON.stringify(value) !== JSON.stringify(sanitized)
      )
        client.register({ [key]: sanitized });
    }
    const sessionValue = client.sessionPersistence?.props[key];
    if (sessionValue !== undefined) {
      const sanitized = sanitizeAgentsTelemetryPayload(sessionValue);
      if (
        sanitized !== sessionValue &&
        JSON.stringify(sessionValue) !== JSON.stringify(sanitized)
      )
        client.sessionPersistence?.register({ [key]: sanitized });
    }
  }
}
