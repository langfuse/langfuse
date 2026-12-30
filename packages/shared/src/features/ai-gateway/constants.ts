/**
 * OTel `service.name` of the AI gateway. On the events table, only spans the
 * gateway uploaded carry it as their `service_name`.
 */
export const AI_GATEWAY_SERVICE_NAME = "langfuse-ai-gateway";

/**
 * Metadata key holding the gateway API key that produced the observation. The
 * gateway always overwrites `langfuse.gateway.*` metadata, so callers cannot
 * set it.
 */
export const AI_GATEWAY_KEY_ID_METADATA_KEY = "langfuse.gateway.api_key.id";

/**
 * Metadata key holding the user a gateway API key is bound to. The gateway
 * always overwrites `langfuse.gateway.*` metadata, so callers cannot set it.
 */
export const AI_GATEWAY_KEY_OWNER_USER_ID_METADATA_KEY =
  "langfuse.gateway.api_key.owner.user_id";

/**
 * Metadata key set to `"block"`, `"redact"`, or `"log"` on any gateway request
 * that matched at least one guardrail (omitted when none matched). Always set
 * by the gateway, never by callers.
 */
export const AI_GATEWAY_GUARDRAILS_OUTCOME_METADATA_KEY =
  "langfuse.gateway.guardrails.outcome";

/**
 * Metadata key prefix for individual matched guardrails:
 * `langfuse.gateway.guardrails.<id> = "block" | "log"` (omitted when a
 * guardrail did not match). Presence in `metadata_names` lets ClickHouse
 * filter on `events_core` via `idx_metadata_names` without reading
 * `metadata_values`.
 */
export const AI_GATEWAY_GUARDRAIL_METADATA_PREFIX =
  "langfuse.gateway.guardrails.";

/**
 * Metadata key prefix stamped by the gateway for each shared spend limit
 * charged by a request: `langfuse.gateway.budgets.<limitId> = "charged"`.
 * Scope-agnostic so historical ClickHouse events remain directly queryable
 * across a future budget-centric migration via `idx_metadata_names`.
 */
export const AI_GATEWAY_BUDGET_METADATA_PREFIX = "langfuse.gateway.budgets.";

/**
 * Metadata key stamped by the gateway when a spend-limited request added no
 * cost to its budget counters (e.g. `"unpriced_cancelled"`). Always
 * overwritten by the gateway, never caller-controlled.
 */
export const AI_GATEWAY_SPEND_UNCHARGED_REASON_METADATA_KEY =
  "langfuse.gateway.spend.uncharged_reason";

/**
 * Value of `AI_GATEWAY_SPEND_UNCHARGED_REASON_METADATA_KEY` when a client
 * cancelled a stream on an unpriced provider-billed-cost model before the
 * provider reported a cost, leaving estimated tokens priced at $0.
 */
export const AI_GATEWAY_UNCHARGED_REASON_UNPRICED_CANCELLED =
  "unpriced_cancelled";

/**
 * Metadata key prefix stamped by the gateway for each organization group the
 * calling key's owner belonged to at request time:
 * `langfuse.gateway.groups.<groupId> = "<displayName>"`.
 * Presence in `metadata_names` lets ClickHouse filter on `events_core` via
 * `idx_metadata_names` without reading `metadata_values`.
 */
export const AI_GATEWAY_GROUP_METADATA_PREFIX = "langfuse.gateway.groups.";

/**
 * Metadata key holding the MCP server ID stamped by the gateway on every MCP
 * call span (`langfuse.gateway.mcp.server.id`). Always overwritten by the
 * gateway, never caller-controlled.
 */
export const AI_GATEWAY_MCP_SERVER_ID_METADATA_KEY =
  "langfuse.gateway.mcp.server.id";

/**
 * Metadata key holding the MCP server name stamped by the gateway on every MCP
 * call span (`langfuse.gateway.mcp.server.name`). Always overwritten by the
 * gateway, never caller-controlled.
 */
export const AI_GATEWAY_MCP_SERVER_NAME_METADATA_KEY =
  "langfuse.gateway.mcp.server.name";

/**
 * Metadata key prefix stamped by the gateway for each MCP server called by a
 * request: `langfuse.gateway.mcp.servers.<serverId> = "<serverName>"`.
 * Presence in `metadata_names` lets ClickHouse filter and group on
 * `events_core` via `idx_metadata_names` without reading `metadata_values`.
 */
export const AI_GATEWAY_MCP_SERVER_METADATA_PREFIX =
  "langfuse.gateway.mcp.servers.";

/**
 * Presence metadata key stamped by the gateway on MCP call spans routed
 * through a virtual MCP server (`langfuse.gateway.mcp.server.virtual = "true"`).
 * Lets ClickHouse split remote vs virtual calls via `idx_metadata_names` even
 * after servers are deleted.
 */
export const AI_GATEWAY_MCP_VIRTUAL_SERVER_METADATA_KEY =
  "langfuse.gateway.mcp.server.virtual";

/**
 * Maximum number of organization groups attached to one gateway request's
 * resolve attribution and generation span metadata. Matches the Rust
 * gateway's per-request group cap (`MAX_USER_GROUPS`).
 */
export const MAX_GATEWAY_USER_GROUPS = 64;

/** gatewayApiFormats are the API formats the AI gateway resolves keys for */
export const gatewayApiFormats = [
  "openai.responses",
  "openai.chat-completions",
  "openai.decisions",
  "openai.embeddings",
  "anthropic.messages",
] as const;
