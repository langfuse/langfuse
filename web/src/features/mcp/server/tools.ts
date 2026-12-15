/**
 * MCP Tools
 *
 * The feature modules whose tools the MCP server offers. To add a feature,
 * create a module in /server/[feature-name]/ and list it in MCP_FEATURES.
 */

import { __dangerouslySkipAuthz } from "@/src/features/public-api/server/enforceAuth";
import type { ToolDefinition, ToolHandler } from "../core/define-tool";
import type { ServerContext } from "../types";
import { telemetryArgument, withTelemetryArgument } from "../core/telemetry";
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

  /** Feature description */
  description: string;

  /** Tools provided by this feature */
  tools: readonly RegisteredTool[];

  /** Whether the feature is offered in the given context (entitlements, flags). */
  isEnabled?: (context: ServerContext) => boolean | Promise<boolean>;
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

const reservedTelemetryTool = MCP_TOOLS.find(
  (tool) => telemetryArgument in (tool.definition.inputSchema.properties ?? {}),
);
if (reservedTelemetryTool) {
  throw new Error(
    `MCP tool '${reservedTelemetryTool.definition.name}' declares \`${telemetryArgument}\`, a reserved parameter`,
  );
}

/**
 * getEnabledTools lists the tools enabled in context, each with the optional
 * telemetry argument, and with a projectId argument when no project is bound.
 */
export async function getEnabledTools(
  context: ServerContext,
): Promise<RegisteredTool[]> {
  const enabled = await Promise.all(
    MCP_FEATURES.map(async (feature: McpFeatureModule) =>
      !feature.isEnabled || (await feature.isEnabled(context))
        ? feature.tools
        : [],
    ),
  );
  const tools = enabled.flat();
  const callable = automationCallableTools(tools, context).map(withTelemetry);
  if (context.projectId) return callable;
  return callable.map(withProjectIdArgument);
}

/** withTelemetry adds the optional telemetry argument to a tool's input schema. */
function withTelemetry(tool: RegisteredTool): RegisteredTool {
  return {
    ...tool,
    definition: {
      ...tool.definition,
      inputSchema: withTelemetryArgument(tool.definition.inputSchema),
    },
  };
}

/** automationCallableTools keeps only the tools an automation may call; other contexts get every tool. */
function automationCallableTools(
  tools: RegisteredTool[],
  context: ServerContext,
): RegisteredTool[] {
  if (context.inAppAgent?.permissions !== "automation") return tools;
  return tools.filter((tool) => canCallTool(tool, context));
}
/**
 * The tool with this name, when its feature is enabled in this context. Only
 * the owning feature's check runs, so a call costs no other feature's lookup.
 */
export async function getEnabledTool(
  name: string,
  context: ServerContext,
): Promise<RegisteredTool | undefined> {
  for (const feature of MCP_FEATURES as readonly McpFeatureModule[]) {
    const tool = feature.tools.find((t) => t.definition.name === name);
    if (tool) {
      return !feature.isEnabled || (await feature.isEnabled(context))
        ? tool
        : undefined;
    }
  }
  return undefined;
}

/**
 * Whether the context may call a listed tool. In-app agent keys list every
 * enabled tool but call only read-only ones, plus the mutating tools a prior
 * approval allowed for this run.
 */
export function canCallTool(
  tool: RegisteredTool,
  context: ServerContext,
): boolean {
  const { inAppAgent } = context;
  if (inAppAgent?.permissions === "automation") {
    return [...inAppAgent.allowedToolNames].some(
      (name) => name === tool.definition.name,
    );
  }
  return (
    !inAppAgent ||
    tool.definition.annotations?.readOnlyHint === true ||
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
