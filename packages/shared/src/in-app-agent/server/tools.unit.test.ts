import { describe, expect, it } from "vitest";

import {
  createInAppAgentToolPolicy,
  canCallWithoutWriteApproval,
  getInAppAgentToolApprovalSource,
  IN_APP_AGENT_AUTO_MODE_GRANT,
  withInAppAgentToolApproval,
} from "./mcpPolicy";
import {
  IN_APP_AGENT_LANGFUSE_MCP_TOOL_POLICIES,
  isInAppAgentSkillAvailable,
  toInAppAgentPrefixedMcpToolName,
} from "../toolPolicies";

describe("createInAppAgentToolPolicy", () => {
  it("allows readers to inspect reports and owners to edit without approval", () => {
    const viewer = createInAppAgentToolPolicy({
      userAccess: { projectRole: "VIEWER" },
    });
    expect(viewer.available.has("getReport")).toBe(true);
    expect(viewer.available.has("validateReport")).toBe(true);
    expect(viewer.available.has("patchReportDraft")).toBe(false);
    const owner = createInAppAgentToolPolicy({
      userAccess: { projectRole: "OWNER" },
    });
    expect(owner.available.has("patchReportDraft")).toBe(true);
    expect(owner.autoApproved.has("patchReportDraft")).toBe(true);
    expect(canCallWithoutWriteApproval("patchReportDraft")).toBe(true);
    expect(
      withInAppAgentToolApproval({ langfuse_patchReportDraft: {} }, owner)
        .langfuse_patchReportDraft,
    ).not.toHaveProperty("requireApproval");
  });
  it("lists experiments with promptExperiments:read", () => {
    expect(IN_APP_AGENT_LANGFUSE_MCP_TOOL_POLICIES.listExperiments.scope).toBe(
      "promptExperiments:read",
    );
    expect(
      IN_APP_AGENT_LANGFUSE_MCP_TOOL_POLICIES.listExperimentItems.scope,
    ).toBe("promptExperiments:read");
  });

  it("keeps listExperiments available to members", () => {
    const asMember = createInAppAgentToolPolicy({
      userAccess: { projectRole: "MEMBER" },
    });

    expect(asMember.available.has("listExperiments")).toBe(true);
    expect(asMember.available.has("listExperimentItems")).toBe(true);
  });

  it("drops a stored grant the user's role no longer covers", () => {
    const grants = ["langfuse_createModel"];

    const asOwner = createInAppAgentToolPolicy({
      userAccess: { projectRole: "OWNER" },
      alwaysAllowedTools: grants,
    });

    expect(asOwner.available.has("createModel")).toBe(true);
    expect(asOwner.autoApproved.has("createModel")).toBe(true);

    const asMember = createInAppAgentToolPolicy({
      userAccess: { projectRole: "MEMBER" },
      alwaysAllowedTools: grants,
    });

    expect(asMember.available.has("createModel")).toBe(false);
    expect(asMember.autoApproved.has("createModel")).toBe(false);
  });

  it("auto-approves only tools the auto mode map allows", () => {
    const grants = [IN_APP_AGENT_AUTO_MODE_GRANT];

    const asOwner = createInAppAgentToolPolicy({
      userAccess: { projectRole: "OWNER" },
      alwaysAllowedTools: grants,
    });

    expect(asOwner.autoApproved.has("createDashboard")).toBe(true);
    expect(asOwner.autoApproved.has("runBatchEvaluation")).toBe(true);
    expect(asOwner.available.has("deleteDashboard")).toBe(true);
    expect(asOwner.autoApproved.has("deleteDashboard")).toBe(false);
    expect(asOwner.autoApproved.has("updatePromptLabels")).toBe(false);

    const asMember = createInAppAgentToolPolicy({
      userAccess: { projectRole: "MEMBER" },
      alwaysAllowedTools: grants,
    });

    expect(asMember.autoApproved.has("createModel")).toBe(false);
  });
});

describe("getInAppAgentToolApprovalSource", () => {
  const ownerPolicy = createInAppAgentToolPolicy({
    userAccess: { projectRole: "OWNER" },
    alwaysAllowedTools: ["langfuse_createTextPrompt"],
  });

  it.each([
    {
      name: "human",
      toolName: "langfuse_createTextPrompt",
      toolCallId: "call-1",
      humanApprovedToolCallId: "call-1",
      source: "human",
    },
    {
      name: "conversation_grant",
      toolName: "langfuse_createTextPrompt",
      toolCallId: "call-2",
      source: "conversation_grant",
    },
    {
      name: "auto for MCP policy",
      toolName: "langfuse_listAnnotationQueues",
      toolCallId: "call-3",
      source: "auto",
    },
    {
      name: "auto for sandbox tools",
      toolName: "read",
      toolCallId: "call-4",
      source: "auto",
    },
  ] as const)(
    "classifies $name",
    ({ toolName, toolCallId, humanApprovedToolCallId, source }) => {
      expect(
        getInAppAgentToolApprovalSource({
          toolName,
          policy: ownerPolicy,
          toolCallId,
          humanApprovedToolCallId,
        }),
      ).toBe(source);
    },
  );
});

describe("isInAppAgentSkillAvailable", () => {
  it("gates the reports skill on patchReportDraft availability", () => {
    expect(isInAppAgentSkillAvailable("langfuse", {})).toBe(true);
    expect(isInAppAgentSkillAvailable("reports", {})).toBe(false);
    expect(
      isInAppAgentSkillAvailable("reports", {
        [toInAppAgentPrefixedMcpToolName("getReport")]: {},
        [toInAppAgentPrefixedMcpToolName("validateReport")]: {},
      }),
    ).toBe(false);
    expect(
      isInAppAgentSkillAvailable("reports", {
        [toInAppAgentPrefixedMcpToolName("patchReportDraft")]: {},
      }),
    ).toBe(true);
  });
});
