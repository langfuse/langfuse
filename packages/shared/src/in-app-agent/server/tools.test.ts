import { describe, expect, it } from "vitest";

import {
  createHaloAutomationToolPolicy,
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
    ).toEqual({});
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

describe("createHaloAutomationToolPolicy", () => {
  it("grants pre-approved ask tools independently of owner write scopes and emits automation_grant", () => {
    const policy = createHaloAutomationToolPolicy(
      ["project:read", "datasets:read"],
      ["createScore", "upsertDatasetItem", "deleteDatasetItem"],
    );

    expect(policy.available.has("listDatasets")).toBe(true);
    expect(policy.available.has("createScore")).toBe(true);
    expect(policy.autoApproved.has("createScore")).toBe(true);
    expect(policy.available.has("upsertDatasetItem")).toBe(true);
    expect(policy.available.has("deleteDatasetItem")).toBe(false);
    expect(policy.available.has("createTextPrompt")).toBe(false);

    expect(
      getInAppAgentToolApprovalSource({
        toolName: "langfuse_createScore",
        policy,
        toolCallId: "call-1",
      }),
    ).toBe("automation_grant");
    expect(
      getInAppAgentToolApprovalSource({
        toolName: "langfuse_listDatasets",
        policy,
        toolCallId: "call-2",
      }),
    ).toBe("auto");
  });

  it("excludes allowWithoutWriteApproval mutating tools until explicitly pre-approved", () => {
    const readOnly = createHaloAutomationToolPolicy([
      "reports:read",
      "reports:CUD",
    ]);
    expect(readOnly.available.has("getReport")).toBe(true);
    expect(readOnly.available.has("patchReportDraft")).toBe(false);

    const withReportWrite = createHaloAutomationToolPolicy(
      ["reports:read"],
      ["patchReportDraft"],
    );
    expect(withReportWrite.available.has("patchReportDraft")).toBe(true);
    expect(
      getInAppAgentToolApprovalSource({
        toolName: "langfuse_patchReportDraft",
        policy: withReportWrite,
        toolCallId: "call-3",
      }),
    ).toBe("automation_grant");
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
