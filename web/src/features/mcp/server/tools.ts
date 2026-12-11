/**
 * MCP Tools
 *
 * The feature modules whose tools the MCP server offers. To add a feature,
 * create a module in /server/[feature-name]/ and list it in MCP_FEATURES.
 */

import { canCallWithoutWriteApproval } from "@langfuse/shared/in-app-agent/server/mcpPolicy";
import { __dangerouslySkipAuthz } from "@/src/features/public-api/server/enforceAuth";
import { authorizeProject } from "@/src/features/rbac/authorize";
import type { ToolDefinition, ToolHandler } from "../core/define-tool";
import type { McpConnectionContext } from "../types";
import type { McpTaskKind } from "../core/tasks";
import type { ServerContext } from "../types";
import type { McpToolset } from "./toolsets";
import { promptsFeature } from "./prompts";
import { skillsFeature } from "./skills";
import { observationsFeature } from "./observations";
import { annotationQueuesFeature } from "./annotationQueues";
import { commentsFeature } from "./comments";
import { datasetsFeature } from "./datasets";
import { healthFeature } from "./health";
import { projectsFeature } from "./projects";
import { scoresFeature } from "./scores";
import { metricsFeature } from "./metrics";
import { modelsFeature } from "./models";
import { llmConnectionsFeature } from "./llmConnections";
import { mediaFeature } from "./media";
import { batchEvaluationsFeature, evalsFeature } from "./evals";
import { dashboardWidgetsFeature } from "./dashboardWidgets";
import { dashboardWidgetAuthoringFeature } from "./dashboardWidgets/authoring";
import { feedbackFeature } from "./feedback";
import { experimentsFeature } from "./experiments";
import { externalMediaStorageFeature } from "@/src/ee/features/external-media-storage/server/mcp";
import { monitorsFeature } from "./monitors";
import { topicsFeature } from "./topics";
import { v4MigrationFeature } from "./v4Migration";
import { appsFeature } from "./apps";
import { reportsFeature } from "./reports";

/** projectIdArgument names the project a tool call runs in, for keys bound to no project. */
export const projectIdArgument = "projectId";

const projectIdArgumentDescription =
  "ID of the project to run this tool in. Take it from a Langfuse URL (`/project/<projectId>/...`) when the user gives one; otherwise call listProjects and match the project's name, and ask the user if more than one matches.";

/** A tool's definition (for the MCP protocol) and its handler. */
export interface RegisteredTool<TName extends string = string> {
  definition: ToolDefinition<TName>;
  handler: ToolHandler<any>;
}

/**
 * A feature domain (prompts, datasets, ...) and its tools.
 *
 * @example
 * ```typescript
 * export const promptsFeature = {
 *   name: "prompts",
 *   description: "Manage Langfuse prompts",
 *   tools: [
 *     { definition: getPromptTool, handler: handleGetPrompt },
 *     { definition: listPromptsTool, handler: handleListPrompts },
 *   ],
 * } as const satisfies McpFeatureModule;
 * ```
 */
export interface McpFeatureModule {
  /** Feature identifier (e.g., 'prompts', 'datasets') */
  name: string;

  /** The toolset clients list this feature's tools by (`?toolsets=`) */
  toolset: McpToolset;

  /** Feature description */
  description: string;

  /** Tools provided by this feature */
  tools: readonly RegisteredTool[];

  /** Whether the feature is offered in the given context (entitlements, flags). */
  isEnabled?: (context: McpConnectionContext) => boolean | Promise<boolean>;
  isEnabled?: (context: ServerContext) => boolean | Promise<boolean>;

  /** Tasks this feature's tools start, served through tasks/get and tasks/cancel. */
  taskKinds?: readonly McpTaskKind[];
}

const MCP_FEATURES = [
  promptsFeature,
  skillsFeature,
  observationsFeature,
  annotationQueuesFeature,
  commentsFeature,
  datasetsFeature,
  healthFeature,
  projectsFeature,
  scoresFeature,
  metricsFeature,
  modelsFeature,
  llmConnectionsFeature,
  mediaFeature,
  evalsFeature,
  batchEvaluationsFeature,
  dashboardWidgetsFeature,
  dashboardWidgetAuthoringFeature,
  feedbackFeature,
  experimentsFeature,
  externalMediaStorageFeature,
  monitorsFeature,
  topicsFeature,
  v4MigrationFeature,
  appsFeature,
  reportsFeature,
] as const satisfies readonly McpFeatureModule[];

export type McpToolName =
  (typeof MCP_FEATURES)[number]["tools"][number]["definition"]["name"];

/**
 * Every tool of every feature, enabled or not.
 * @knipignore Lets policy tests check the complete registry, including disabled tools.
 */
export const MCP_TOOLS: readonly RegisteredTool[] = MCP_FEATURES.flatMap(
  (feature: McpFeatureModule) => feature.tools,
);

const invalidToolName = MCP_TOOLS.find(
  ({ definition }) => !/^[a-z][a-zA-Z0-9]*$/.test(definition.name),
);
if (invalidToolName) {
  throw new Error(
    `MCP tool '${invalidToolName.definition.name}' must use camelCase`,
  );
}

const duplicate = MCP_TOOLS.find(
  (tool, index) =>
    MCP_TOOLS.findIndex(
      (other) => other.definition.name === tool.definition.name,
    ) !== index,
);
if (duplicate) {
  throw new Error(
    `MCP tool '${duplicate.definition.name}' is defined more than once`,
  );
}

const reservedProjectIdTool = MCP_TOOLS.find(
  (tool) => projectIdArgument in (tool.definition.inputSchema.properties ?? {}),
);
if (reservedProjectIdTool) {
  throw new Error(
    `MCP tool '${reservedProjectIdTool.definition.name}' declares \`${projectIdArgument}\`, a reserved parameter`,
  );
}

/** getEnabledTools lists the tools enabled in context, adding a projectId argument when no project is bound. */
export async function getEnabledTools(
  context: McpConnectionContext,
  context: ServerContext,
): Promise<RegisteredTool[]> {
  const enabled = await Promise.all(
    MCP_FEATURES.map(async (feature: McpFeatureModule) =>
      isFeatureSelected(feature, context.selectedToolsets) &&
      (!feature.isEnabled || (await feature.isEnabled(context)))
        ? feature.tools
        : [],
    ),
  );
  const tools = enabled
    .flat()
    .filter(
      (tool) =>
        (tool.definition.isAvailable?.(context) ?? true) &&
        isAuthorizedToList(tool, context) &&
        (context.inAppAgent?.permissions !== "automation" ||
          canCallTool(tool, context)),
    );
  if (context.projectId) return tools;
  return tools.map(withProjectIdArgument);
}

/**
 * getEnabledTaskKinds lists the task kinds of the features enabled in context.
 * A `?toolsets=` selection does not narrow it: it only hides tool definitions.
 */
export async function getEnabledTaskKinds(
  context: ServerContext,
): Promise<McpTaskKind[]> {
  // Only features with tasks are checked, so other requests pay nothing.
  const withTasks = MCP_FEATURES.filter(
    (feature: McpFeatureModule) => (feature.taskKinds?.length ?? 0) > 0,
  );
  const enabled = await Promise.all(
    withTasks.map(async (feature: McpFeatureModule) =>
      !feature.isEnabled || (await feature.isEnabled(context))
        ? (feature.taskKinds ?? [])
        : [],
    ),
  );
  return enabled.flat();
}

/** isFeatureSelected is whether the client's `?toolsets=` selection lists the feature. */
function isFeatureSelected(
  feature: McpFeatureModule,
  selectedToolsets: ReadonlySet<McpToolset> | undefined,
): boolean {
  return !selectedToolsets || selectedToolsets.has(feature.toolset);
}

/**
 * Whether tools/list offers a tool: the credential may run its action in its
 * bound project or, bound to none, in at least one project it reaches. Calls
 * are still authorized on the project they name.
 */
function isAuthorizedToList(
  tool: RegisteredTool,
  context: ServerContext,
): boolean {
  const { action, additionalActions = [] } = tool.definition;
  if (action === __dangerouslySkipAuthz) return true;
  return listedProjectIds(context).some((projectId) =>
    [action, ...additionalActions].every(
      (required) => authorizeProject(context.auth, required, projectId).success,
    ),
  );
}

/** listedProjectIds are the projects tools/list checks: the bound one, else every project the credential reaches. */
function listedProjectIds(context: ServerContext): string[] {
  if (context.projectId) return [context.projectId];
  const { principal } = context.auth;
  if (principal.kind === "admin") return [];
  return principal.organizations.flatMap((org) => org.projectIds);
}

/**
 * The tool with this name, when its feature is enabled in this context. Only
 * the owning feature's check runs, so a call costs no other feature's lookup.
 */
export async function getEnabledTool(
  name: string,
  context: McpConnectionContext,
  context: ServerContext,
): Promise<RegisteredTool | undefined> {
  for (const feature of MCP_FEATURES as readonly McpFeatureModule[]) {
    const tool = feature.tools.find((t) => t.definition.name === name);
    if (tool) {
      if (tool.definition.isAvailable?.(context) === false) return undefined;
      return !feature.isEnabled || (await feature.isEnabled(context))
        ? tool
        : undefined;
    }
  }
  return undefined;
}

/**
 * Whether the context may call a listed tool. In-app agent keys call only
 * read-only tools, plus the mutating tools a prior approval allowed for this
 * run; an automation calls only the tools its run allows.
 */
export function canCallTool(
  tool: RegisteredTool,
  context: McpConnectionContext,
  context: ServerContext,
): boolean {
  const { inAppAgent } = context;
  if (inAppAgent?.permissions === "automation") {
    return [...inAppAgent.allowedToolNames].some(
      (name) => name === tool.definition.name,
    );
  }
  const principal = context.auth?.principal;
  return (
    !inAppAgent ||
    tool.definition.annotations?.readOnlyHint === true ||
    (canCallWithoutWriteApproval(tool.definition.name) &&
      Boolean(principal?.kind === "apiKey" && principal.isInAppAgentKey)) ||
    (inAppAgent.permissions === "tool-allowlist" &&
      inAppAgent.allowedToolNames.some((name) => name === tool.definition.name))
  );
}

/** withProjectIdArgument adds the required projectId argument to a project tool's input schema. */
function withProjectIdArgument(tool: RegisteredTool): RegisteredTool {
  const { definition } = tool;
  if (definition.action === __dangerouslySkipAuthz) return tool;
  const { inputSchema } = definition;
  return {
    ...tool,
    definition: {
      ...definition,
      inputSchema: {
        ...inputSchema,
        properties: {
          ...inputSchema.properties,
          [projectIdArgument]: {
            type: "string",
            description: projectIdArgumentDescription,
          },
        },
        required: [...(inputSchema.required ?? []), projectIdArgument],
      },
    },
  };
}
