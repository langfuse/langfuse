import { describe, expect, expectTypeOf, it } from "vitest";

import {
  createInAppAgentToolPolicy,
  getInAppAgentMcpAllowedToolNames,
  IN_APP_AGENT_LANGFUSE_MCP_TOOL_POLICIES,
  InAppAgentMcpRunOverrideSchema,
  type InAppAgentLangfuseMcpToolName,
} from "@langfuse/shared/in-app-agent/server/mcpPolicy";
import { MCP_TOOLS, type McpToolName } from "@/src/features/mcp/server/tools";
import { skillsFeature } from "@/src/features/mcp/server/skills";

// Offered only to keys bound to no project, so never to the project-bound in-app agent.
const unboundKeyOnlyToolNames = [
  "listProjects",
] as const satisfies readonly McpToolName[];
type UnboundKeyOnlyToolName = (typeof unboundKeyOnlyToolNames)[number];

describe("IN_APP_AGENT_LANGFUSE_MCP_TOOL_POLICIES", () => {
  it("exposes read-only Skills MCP tools to the assistant with skills read access", () => {
    const policy = createInAppAgentToolPolicy({
      userAccess: { projectRole: "VIEWER" },
    });
    for (const { definition } of skillsFeature.tools.filter(
      ({ definition }) => definition.annotations?.readOnlyHint === true,
    )) {
      expect(
        MCP_TOOLS.find((tool) => tool.definition.name === definition.name)
          ?.definition,
      ).toEqual(definition);
      expect(definition.action).toBe("skills:read");
      expect(definition.annotations?.readOnlyHint).toBe(true);
      expect([...policy.available]).toContain(definition.name);
      expect([...policy.autoApproved]).toContain(definition.name);
    }
  });

  it.each(["createSkillVersion", "updateSkillLabels", "updateSkillTags"])(
    "requires approval for %s and excludes viewers even with a stored grant",
    (toolName) => {
      const memberPolicy = createInAppAgentToolPolicy({
        userAccess: { projectRole: "MEMBER" },
      });
      expect([...memberPolicy.available]).toContain(toolName);
      expect([...memberPolicy.autoApproved]).not.toContain(toolName);
      expect(getInAppAgentMcpAllowedToolNames(memberPolicy)).not.toContain(
        toolName,
      );

      const grantedMemberPolicy = createInAppAgentToolPolicy({
        userAccess: { projectRole: "MEMBER" },
        alwaysAllowedTools: [`langfuse_${toolName}`],
      });
      expect(getInAppAgentMcpAllowedToolNames(grantedMemberPolicy)).toContain(
        toolName,
      );

      const viewerPolicy = createInAppAgentToolPolicy({
        userAccess: { projectRole: "VIEWER" },
        alwaysAllowedTools: [`langfuse_${toolName}`],
      });
      expect([...viewerPolicy.available]).not.toContain(toolName);
      expect([...viewerPolicy.autoApproved]).not.toContain(toolName);
      expect(getInAppAgentMcpAllowedToolNames(viewerPolicy)).not.toContain(
        toolName,
      );
      const definition = MCP_TOOLS.find(
        (tool) => tool.definition.name === toolName,
      )?.definition;
      expect(definition?.action).toBe("skills:CUD");
      expect(definition?.annotations?.destructiveHint).toBe(true);
      expect(definition?.annotations?.readOnlyHint).not.toBe(true);
    },
  );

  it("does not expose Skills MCP tools without user access", () => {
    const policy = createInAppAgentToolPolicy({});
    for (const { definition } of skillsFeature.tools) {
      expect([...policy.available]).not.toContain(definition.name);
      expect([...policy.autoApproved]).not.toContain(definition.name);
    }
  });

  it("resolves former tool names in stored grants and run overrides", () => {
    const policy = createInAppAgentToolPolicy({
      userAccess: { projectRole: "OWNER" },
      alwaysAllowedTools: ["langfuse_attachEvaluatorToEvaluationRule"],
    });
    expect([...policy.autoApproved]).toContain("attachEvaluatorToRule");

    expect(
      InAppAgentMcpRunOverrideSchema.parse({
        toolName: "attachEvaluatorToEvaluationRule",
        toolNames: ["attachEvaluatorToEvaluationRule", "upsertDataset"],
      }),
    ).toEqual({ toolNames: ["attachEvaluatorToRule", "upsertDataset"] });
  });

  it("classifies every Langfuse MCP tool exactly once", () => {
    expectTypeOf<InAppAgentLangfuseMcpToolName>().toEqualTypeOf<
      Exclude<McpToolName, UnboundKeyOnlyToolName>
    >();

    const registeredToolNames = MCP_TOOLS.map((tool) => tool.definition.name)
      .filter(
        (name) =>
          !(unboundKeyOnlyToolNames as readonly string[]).includes(name),
      )
      .sort();
    const classifiedToolNames = Object.keys(
      IN_APP_AGENT_LANGFUSE_MCP_TOOL_POLICIES,
    ).sort();

    expect(classifiedToolNames).toEqual(registeredToolNames);
  });
});
