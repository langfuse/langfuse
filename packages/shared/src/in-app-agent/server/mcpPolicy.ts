import { EventType } from "@ag-ui/core";
import { z } from "zod";

import type { ProjectScope } from "../../features/rbac/projectAccessRights";
import { hasProjectAccessByRole } from "../../features/rbac/projectAccessRights";
import type { Role } from "../../db";
import { IN_APP_AGENT_PRODUCT_URL_TOOL_NAME } from "../constants";
import {
  getInAppAgentBatchStepToolNames,
  isInAppAgentBatchToolName,
} from "../batch";
import {
  buildInAppAgentToolApprovalEvent,
  type InAppAgentApprovalMode,
  type InAppAgentToolApprovalSource,
} from "../approvalEvents";
import type { AgUiCustomEvent, AgUiEvent } from "../schema";
import {
  IN_APP_AGENT_LANGFUSE_MCP_TOOL_POLICIES,
  IN_APP_AGENT_LANGFUSE_MCP_TOOL_PREFIX,
  isInAppAgentAutoModeTool,
  toInAppAgentPrefixedMcpToolName,
  type InAppAgentLangfuseMcpToolName,
  type InAppAgentMcpToolPolicy,
} from "../toolPolicies";

export type InAppAgentUserAccess = {
  projectRole: Role;
};

/** Durable grants retain the MCP surface prefix to avoid cross-surface collisions. */
export type InAppAgentPrefixedLangfuseMcpToolName =
  `${typeof IN_APP_AGENT_LANGFUSE_MCP_TOOL_PREFIX}${InAppAgentLangfuseMcpToolName}`;

/**
 * List tools that page with `cursor` in and `meta.cursor` out. The batch tool
 * only follows pagination for these.
 */
export const IN_APP_AGENT_CURSOR_PAGINATED_MCP_TOOL_NAMES =
  new Set<InAppAgentLangfuseMcpToolName>([
    "listObservations",
    "listScores",
    "listPrompts",
    "listExperiments",
    "listExperimentItems",
  ]);

/** Tools a batch may not call: UI-only results and approval-bound inputs. */
export const IN_APP_AGENT_BATCH_EXCLUDED_MCP_TOOL_NAMES =
  new Set<InAppAgentLangfuseMcpToolName>(["renderWidget", "patchReportDraft"]);

export const IN_APP_AGENT_LANGFUSE_MCP_TOOL_NAMES =
  new Set<InAppAgentLangfuseMcpToolName>(
    Object.keys(
      IN_APP_AGENT_LANGFUSE_MCP_TOOL_POLICIES,
    ) as InAppAgentLangfuseMcpToolName[],
  );

const InAppAgentLangfuseMcpToolNameSchema =
  z.custom<InAppAgentLangfuseMcpToolName>(
    (value) =>
      typeof value === "string" &&
      IN_APP_AGENT_LANGFUSE_MCP_TOOL_NAMES.has(
        value as InAppAgentLangfuseMcpToolName,
      ),
    { message: "Invalid MCP tool name" },
  );

export const InAppAgentMcpRunOverrideSchema = z
  .union([
    z.object({ toolNames: z.array(InAppAgentLangfuseMcpToolNameSchema) }),
    z.object({ toolName: InAppAgentLangfuseMcpToolNameSchema }),
  ])
  .transform((override) => ({
    toolNames:
      "toolNames" in override ? override.toolNames : [override.toolName],
  }));

export async function createInAppAgentMcpRunOverride(params: {
  toolNames: InAppAgentLangfuseMcpToolName[];
}) {
  return JSON.stringify({
    // Older web pods read the singular field during rolling deploys.
    toolName: params.toolNames[0],
    toolNames: params.toolNames,
  });
}

export const IN_APP_AGENT_AUTO_APPROVED_EXTERNAL_TOOL_NAMES = new Set([
  IN_APP_AGENT_PRODUCT_URL_TOOL_NAME,
]);

export const IN_APP_AGENT_SANDBOX_TOOL_NAMES = new Set([
  "read",
  "write",
  "edit",
  "bash",
]);

// Read-only tools of the Langfuse docs MCP server. Any other tool on the docs
// server, such as submitFeedback or one added later, needs approval.
const IN_APP_AGENT_AUTO_APPROVED_DOCS_TOOL_NAMES = [
  "langfuseDocs_searchLangfuseDocs",
  "langfuseDocs_getLangfuseDocsPage",
  "langfuseDocs_getLangfuseOverview",
] as const;

// Runtime-owned tools and the read-only docs tools never suspend.
const IN_APP_AGENT_LOCAL_AUTO_APPROVED_TOOL_NAMES = new Set<string>([
  ...IN_APP_AGENT_AUTO_APPROVED_EXTERNAL_TOOL_NAMES,
  ...IN_APP_AGENT_SANDBOX_TOOL_NAMES,
  ...IN_APP_AGENT_AUTO_APPROVED_DOCS_TOOL_NAMES,
]);

export function isMcpToolName(
  input: string,
): input is InAppAgentLangfuseMcpToolName {
  return IN_APP_AGENT_LANGFUSE_MCP_TOOL_NAMES.has(
    input as InAppAgentLangfuseMcpToolName,
  );
}

export function canCallWithoutWriteApproval(name: string): boolean {
  if (!isMcpToolName(name)) return false;
  const policy: InAppAgentMcpToolPolicy =
    IN_APP_AGENT_LANGFUSE_MCP_TOOL_POLICIES[name];
  return (
    policy.approval === "none" && policy.allowWithoutWriteApproval === true
  );
}

export function getInAppAgentRegistryToolName(
  toolName: string | undefined,
): InAppAgentLangfuseMcpToolName | undefined {
  if (!toolName?.startsWith(IN_APP_AGENT_LANGFUSE_MCP_TOOL_PREFIX)) {
    return undefined;
  }

  const registryToolName = toolName.slice(
    IN_APP_AGENT_LANGFUSE_MCP_TOOL_PREFIX.length,
  );

  return isMcpToolName(registryToolName) ? registryToolName : undefined;
}

export function getInAppAgentPrefixedToolName(
  toolName: string | undefined,
): InAppAgentPrefixedLangfuseMcpToolName | undefined {
  const registryToolName = getInAppAgentRegistryToolName(toolName);

  return registryToolName
    ? toInAppAgentPrefixedMcpToolName(registryToolName)
    : undefined;
}

function isInAppAgentLangfuseMcpToolAvailable(params: {
  toolName: InAppAgentLangfuseMcpToolName;
  userAccess?: InAppAgentUserAccess;
}): boolean {
  const role = params.userAccess?.projectRole;
  if (!role) {
    return false;
  }

  const policy: InAppAgentMcpToolPolicy =
    IN_APP_AGENT_LANGFUSE_MCP_TOOL_POLICIES[params.toolName];

  if (!policy) {
    return false;
  }

  return [policy.scope, ...(policy.additionalScopes ?? [])].every((scope) =>
    hasProjectAccessByRole({ role, scope }),
  );
}

/**
 * Stored in `alwaysAllowedTools` to turn on auto mode: tools whose approval is
 * `ask` run without asking. It is not a tool name, so older
 * code ignores it.
 */
export const IN_APP_AGENT_AUTO_MODE_GRANT = "halo:auto";

export function getInAppAgentApprovalMode(
  alwaysAllowedTools: readonly string[],
): InAppAgentApprovalMode {
  return alwaysAllowedTools.includes(IN_APP_AGENT_AUTO_MODE_GRANT)
    ? "auto"
    : "ask";
}

export type InAppAgentToolPolicy = {
  readonly available: ReadonlySet<InAppAgentLangfuseMcpToolName>;
  readonly autoApproved: ReadonlySet<InAppAgentLangfuseMcpToolName>;
};

export function createHaloAutomationToolPolicy(
  scopes: readonly ProjectScope[],
): InAppAgentToolPolicy {
  const allowed = new Set(
    [...IN_APP_AGENT_LANGFUSE_MCP_TOOL_NAMES].filter((toolName) => {
      const policy: InAppAgentMcpToolPolicy =
        IN_APP_AGENT_LANGFUSE_MCP_TOOL_POLICIES[toolName];
      return (
        policy.approval === "none" &&
        [policy.scope, ...(policy.additionalScopes ?? [])].every((scope) =>
          scopes.includes(scope),
        )
      );
    }),
  );
  return { available: allowed, autoApproved: allowed };
}

export function createInAppAgentToolPolicy(params: {
  userAccess?: InAppAgentUserAccess;
  alwaysAllowedTools?: Iterable<string>;
}): InAppAgentToolPolicy {
  const available = new Set<InAppAgentLangfuseMcpToolName>();
  const autoApproved = new Set<InAppAgentLangfuseMcpToolName>();

  for (const toolName of IN_APP_AGENT_LANGFUSE_MCP_TOOL_NAMES) {
    if (
      !isInAppAgentLangfuseMcpToolAvailable({
        toolName,
        userAccess: params.userAccess,
      })
    ) {
      continue;
    }

    available.add(toolName);

    if (IN_APP_AGENT_LANGFUSE_MCP_TOOL_POLICIES[toolName].approval === "none") {
      autoApproved.add(toolName);
    }
  }

  for (const grant of params.alwaysAllowedTools ?? []) {
    if (grant === IN_APP_AGENT_AUTO_MODE_GRANT) {
      for (const toolName of available) {
        if (isInAppAgentAutoModeTool(toolName)) {
          autoApproved.add(toolName);
        }
      }
      continue;
    }

    const toolName = getInAppAgentRegistryToolName(grant);

    if (toolName && available.has(toolName)) {
      autoApproved.add(toolName);
    }
  }

  return { available, autoApproved };
}

export function getInAppAgentMcpAllowedToolNames(
  policy: InAppAgentToolPolicy,
  oneOffToolNames: Iterable<InAppAgentLangfuseMcpToolName> = [],
): InAppAgentLangfuseMcpToolName[] {
  const allowed = new Set<InAppAgentLangfuseMcpToolName>();

  // Keep the current approval first for legacy web pods that accept one tool.
  for (const oneOffToolName of oneOffToolNames) {
    if (policy.available.has(oneOffToolName)) {
      allowed.add(oneOffToolName);
    }
  }

  for (const toolName of policy.autoApproved) {
    if (IN_APP_AGENT_LANGFUSE_MCP_TOOL_POLICIES[toolName].approval !== "none") {
      allowed.add(toolName);
    }
  }

  return [...allowed];
}

/**
 * MCP tools a human approval covers: the approved tool itself, or every step
 * tool of an approved batch.
 */
export function getInAppAgentApprovedMcpToolNames(
  approvalRequest: { toolName?: string; args?: unknown } | undefined,
): InAppAgentLangfuseMcpToolName[] {
  if (!approvalRequest) {
    return [];
  }

  const toolNames = isInAppAgentBatchToolName(approvalRequest.toolName)
    ? getInAppAgentBatchStepToolNames(approvalRequest.args)
    : [approvalRequest.toolName];

  return toolNames.flatMap((toolName) => {
    const registryToolName = getInAppAgentRegistryToolName(
      toolName === undefined ||
        toolName.startsWith(IN_APP_AGENT_LANGFUSE_MCP_TOOL_PREFIX)
        ? toolName
        : `${IN_APP_AGENT_LANGFUSE_MCP_TOOL_PREFIX}${toolName}`,
    );
    return registryToolName ? [registryToolName] : [];
  });
}

export function filterInAppAgentAvailableLangfuseMcpTools<TTool>(params: {
  tools: Partial<Record<InAppAgentLangfuseMcpToolName, TTool>> | undefined;
  policy: InAppAgentToolPolicy;
}): Partial<Record<InAppAgentLangfuseMcpToolName, TTool>> {
  return Object.fromEntries(
    Object.entries(params.tools ?? {}).flatMap(([toolName, tool]) => {
      if (!isMcpToolName(toolName) || !params.policy.available.has(toolName)) {
        return [];
      }

      return [[toolName, tool] as const];
    }),
  );
}

type InAppAgentTool = object;

/**
 * Tools without side effects, which one model step may run at the same time.
 * Not the same as auto-approved: grants, auto mode, and the sandbox let tools
 * write without asking.
 */
export function isInAppAgentReadOnlyToolName(toolName: string): boolean {
  const registryToolName = getInAppAgentRegistryToolName(toolName);

  if (registryToolName) {
    return (
      IN_APP_AGENT_LANGFUSE_MCP_TOOL_POLICIES[registryToolName].approval ===
        "none" && !canCallWithoutWriteApproval(registryToolName)
    );
  }

  return (
    toolName === IN_APP_AGENT_PRODUCT_URL_TOOL_NAME ||
    IN_APP_AGENT_AUTO_APPROVED_DOCS_TOOL_NAMES.some((name) => name === toolName)
  );
}

// Mastra runs a step one call at a time when it includes a tool that can
// suspend, so this keeps a tool that may write from overlapping another call.
const EXCLUSIVE_TOOL_OPTIONS = { suspendSchema: z.any() };

export function withInAppAgentToolApproval<TTool extends InAppAgentTool>(
  tools: Record<string, TTool>,
  policy: InAppAgentToolPolicy,
): Record<string, TTool | (TTool & { requireApproval: true })> {
  return Object.fromEntries(
    Object.entries(tools).map(([toolName, tool]) => [
      toolName,
      {
        ...tool,
        ...(isInAppAgentReadOnlyToolName(toolName)
          ? {}
          : EXCLUSIVE_TOOL_OPTIONS),
        ...(isInAppAgentAutoApprovedToolName(toolName, policy) ||
        hasConditionalApproval(tool)
          ? {}
          : { requireApproval: true }),
      },
    ]),
  ) as Record<string, TTool | (TTool & { requireApproval: true })>;
}

// A function-valued requireApproval decides per call; Mastra runs it before
// pausing, so overwriting it would drop the tool's own decision.
function hasConditionalApproval(tool: InAppAgentTool) {
  return (
    "requireApproval" in tool && typeof tool.requireApproval === "function"
  );
}

function isInAppAgentAutoApprovedToolName(
  toolName: string,
  policy: InAppAgentToolPolicy,
): boolean {
  const source = getInAppAgentToolApprovalSource({
    toolName,
    policy,
    toolCallId: "",
  });

  return source !== undefined && source !== "human";
}

export function getInAppAgentToolApprovalSource(params: {
  toolName: string;
  policy: InAppAgentToolPolicy;
  toolCallId: string;
  humanApprovedToolCallId?: string;
}): InAppAgentToolApprovalSource | undefined {
  if (
    params.humanApprovedToolCallId &&
    params.toolCallId === params.humanApprovedToolCallId
  ) {
    return "human";
  }

  if (IN_APP_AGENT_LOCAL_AUTO_APPROVED_TOOL_NAMES.has(params.toolName)) {
    return "auto";
  }

  const registryToolName = getInAppAgentRegistryToolName(params.toolName);

  if (
    registryToolName === undefined ||
    !params.policy.autoApproved.has(registryToolName)
  ) {
    return undefined;
  }

  return IN_APP_AGENT_LANGFUSE_MCP_TOOL_POLICIES[registryToolName].approval ===
    "none"
    ? "auto"
    : "conversation_grant";
}

export function buildInAppAgentToolApprovalSidecar(params: {
  toolCallId: string;
  toolName: string;
  policy: InAppAgentToolPolicy;
  humanApprovedToolCallId?: string;
}): AgUiCustomEvent | undefined {
  const source = getInAppAgentToolApprovalSource(params);

  if (!source) {
    return undefined;
  }

  return buildInAppAgentToolApprovalEvent({
    toolCallId: params.toolCallId,
    toolName: params.toolName,
    source,
  });
}

export function withInAppAgentToolApprovalSidecars(params: {
  events: readonly AgUiEvent[];
  policy: InAppAgentToolPolicy;
  humanApprovedToolCallId?: string;
}): AgUiEvent[] {
  return params.events.flatMap((event) => {
    if (event.type !== EventType.TOOL_CALL_START) {
      return [event];
    }

    const toolCallId =
      typeof event.toolCallId === "string" ? event.toolCallId : undefined;
    const toolName =
      typeof event.toolCallName === "string" ? event.toolCallName : undefined;

    if (!toolCallId || !toolName) {
      return [event];
    }

    const sidecar = buildInAppAgentToolApprovalSidecar({
      toolCallId,
      toolName,
      policy: params.policy,
      humanApprovedToolCallId: params.humanApprovedToolCallId,
    });

    return sidecar ? [event, sidecar] : [event];
  });
}
