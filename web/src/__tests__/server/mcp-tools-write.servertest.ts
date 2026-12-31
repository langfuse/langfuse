const queueMocks = vi.hoisted(() => ({
  batchActionQueueAdd: vi.fn(),
}));

// Mock queue operations to avoid Redis dependency in tests
vi.mock("@langfuse/shared/src/server", async () => {
  const actual = await vi.importActual("@langfuse/shared/src/server");
  return {
    ...actual,
    BatchActionQueue: {
      getInstance: () => ({ add: queueMocks.batchActionQueueAdd }),
    },
    // Mock queue getInstance to return a no-op queue
    EventPropagationQueue: {
      getInstance: () => ({
        add: vi.fn().mockResolvedValue(undefined),
        disconnect: vi.fn(),
      }),
    },
    EntityChangeQueue: {
      getInstance: () => ({
        add: vi.fn().mockResolvedValue(undefined),
        disconnect: vi.fn(),
      }),
    },
  };
});

// Code evaluators are gated behind deployment config; enable them for the
// code-path coverage below without depending on a real dispatcher.
vi.mock(
  "@/src/features/evals/server/isCodeEvalEnabled",
  async (importActual) => ({
    ...(await importActual<object>()),
    isCodeEvalEnabled: vi.fn(() => true),
    isCodeEvalSourceCodeLanguageSupported: vi.fn(() => true),
  }),
);

// Skip evaluator configuration validation so these tool tests do not require
// a provisioned default eval model.
vi.mock(
  "@/src/features/evals/server/evaluator-preflight",
  async (importActual) => ({
    ...(await importActual<object>()),
    getEvaluatorDefinitionConfigurationError: vi.fn(async () => null),
    getEvaluatorDefinitionPreflightError: vi.fn(async () => null),
  }),
);

import { EvaluatorBlockReason, prisma, Role } from "@langfuse/shared/src/db";
import { nanoid } from "nanoid";
import { z } from "zod";
import {
  EvalTargetObject,
  LLMAdapter,
  PROMPT_LABELS_MAX_COUNT,
  SkillVersionSchema,
} from "@langfuse/shared";
import { handleUpdateSkillLabels } from "@/src/features/mcp/server/skills/tools/updateSkillLabels";
import { handleUpdateSkillTags } from "@/src/features/mcp/server/skills/tools/updateSkillTags";
import { handleGetSkill } from "@/src/features/mcp/server/skills/tools/getSkill";
import { handleCreateSkillVersion } from "@/src/features/mcp/server/skills/tools/createSkillVersion";
import { handleLoadSkill } from "@/src/features/mcp/server/skills/tools/loadSkill";
import { handleLoadSkillResource } from "@/src/features/mcp/server/skills/tools/loadSkillResource";
import {
  createInAppAgentMcpContext,
  createMcpTestSetup,
  createPromptInDb,
  createUserWithOrgRole,
  mcpEvalOutputDefinition,
  mcpWidgetDefinition,
  protectPromptLabel,
  verifyAuditLog,
  verifyToolAnnotations,
} from "./mcp-helpers";
import { mockAuthContext } from "@/src/__tests__/server/mcp-auth-fixtures";
import {
  DeleteDatasetRunMcpInput,
  PostDatasetItemMcpInput,
} from "@/src/features/mcp/server/datasets/schema";

// Import MCP tool handlers directly
import { handleCreateTextPrompt } from "@/src/features/mcp/server/prompts/tools/createTextPrompt";
import { handleCreateChatPrompt } from "@/src/features/mcp/server/prompts/tools/createChatPrompt";
import { handleUpdatePromptLabels } from "@/src/features/mcp/server/prompts/tools/updatePromptLabels";
import { handleCreateAnnotationQueue } from "@/src/features/mcp/server/annotationQueues/tools/createAnnotationQueue";
import {
  createEvaluatorTool,
  handleCreateEvaluator,
} from "@/src/features/mcp/server/evals/tools/createEvaluator";
import {
  updateEvaluatorTool,
  handleUpdateEvaluator,
} from "@/src/features/mcp/server/evals/tools/updateEvaluator";
import { handleGetEvaluator } from "@/src/features/mcp/server/evals/tools/getEvaluator";
import { handleListEvaluators } from "@/src/features/mcp/server/evals/tools/listEvaluators";
import {
  McpEvaluatorInput,
  McpUpdateEvaluatorInput,
} from "@/src/features/mcp/server/evals/tools/evaluatorInput";
import {
  createEvaluationRuleTool,
  handleCreateEvaluationRule,
} from "@/src/features/mcp/server/evals/tools/createEvaluationRule";
import { handleUpdateEvaluationRule } from "@/src/features/mcp/server/evals/tools/updateEvaluationRule";
import { handleDeleteEvaluationRule } from "@/src/features/mcp/server/evals/tools/deleteEvaluationRule";
import { handleListEvaluationRules } from "@/src/features/mcp/server/evals/tools/listEvaluationRules";
import { handleDeleteEvaluator } from "@/src/features/mcp/server/evals/tools/deleteEvaluator";
import {
  handleTestEvaluator,
  testEvaluatorTool,
} from "@/src/features/mcp/server/evals/tools/testEvaluator";
import {
  deleteExternalMediaStorageTool,
  handleConfigureExternalMediaStorage,
  handleDeleteExternalMediaStorage,
  handleGetExternalMediaStorage,
} from "@/src/ee/features/external-media-storage/server/mcp/tools";
import { externalMediaStorageFeature } from "@/src/ee/features/external-media-storage/server/mcp";
import { evalsFeature } from "@/src/features/mcp/server/evals";
import { handleGetEvaluationRule } from "@/src/features/mcp/server/evals/tools/getEvaluationRule";
import { handleRunBatchEvaluation } from "@/src/features/mcp/server/evals/tools/runBatchEvaluation";
import { env } from "@/src/env.mjs";
import { env as sharedEnv } from "@langfuse/shared/src/env";
import { encrypt } from "@langfuse/shared/encryption";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import {
  createApiKey,
  createBasicAuthHeader,
  createEvent,
  createEventsCh,
} from "@langfuse/shared/src/server";
import {
  OrganizationId,
  ProjectId,
  SystemRoleId,
  UserId,
} from "@langfuse/shared/rbac";
import { createMcpServer } from "@/src/features/mcp/server/mcpServer";
import { authenticator } from "@/src/features/apiKeys/server/auth/authenticator";
import {
  deleteDefaultEvaluationModelTool,
  getDefaultEvaluationModelTool,
  handleDeleteDefaultEvaluationModel,
  handleGetDefaultEvaluationModel,
  handleSetDefaultEvaluationModel,
  setDefaultEvaluationModelTool,
} from "@/src/features/mcp/server/evals/tools/defaultEvaluationModel";
import { EvaluatorService } from "@/src/features/evals/v2/server/evaluators/evaluatorService";
import {
  handleAttachEvaluatorToEvaluationRule,
  handleDetachEvaluatorFromEvaluationRule,
} from "@/src/features/mcp/server/evals/tools/manageEvaluationRuleEvaluators";
import { handleCreateDashboardWidget } from "@/src/features/mcp/server/dashboardWidgets/tools/createDashboardWidget";
import {
  createDashboardTool,
  updateDashboardTool,
  handleAddDashboardPlacement,
  handleCreateDashboard,
  handleDeleteDashboard,
  handleDeleteDashboardPlacement,
  handleDeleteDashboardWidget,
  handleGetDashboard,
  handleGetDashboardWidget,
  handleUpdateDashboardPlacement,
  handleUpdateDashboard,
  handleUpdateDashboardWidget,
} from "@/src/features/mcp/server/dashboardWidgets/tools/dashboardCrud";
import { dashboardWidgetsFeature } from "@/src/features/mcp/server/dashboardWidgets";
import { dashboardWidgetAuthoringFeature } from "@/src/features/mcp/server/dashboardWidgets/authoring";
import { DashboardSchema } from "@/src/features/public-api/types/unstable-dashboards";

const createScoreConfig = async (projectId: string) =>
  prisma.scoreConfig.create({
    data: {
      id: nanoid(),
      projectId,
      name: `mcp-score-${nanoid()}`,
      dataType: "NUMERIC",
    },
  });

const createStableLlmEvaluatorForMcpWriteTest = async (
  setup: Awaited<ReturnType<typeof createMcpTestSetup>>,
  name = `mcp-stable-eval-${nanoid()}`,
) =>
  (await handleCreateEvaluator(
    {
      name,
      type: "LLM_AS_JUDGE",
      prompt: "Judge {{input}} against {{output}}",
      outputDefinition: mcpEvalOutputDefinition,
      variableMapping: [
        { templateVariable: "input", selectedColumnId: "input" },
        { templateVariable: "output", selectedColumnId: "output" },
      ],
    },
    setup.context,
  )) as { id: string; name: string; versions: Array<{ version: number }> };

const createLlmEvaluationRuleForMcpWriteTest = async (
  setup: Awaited<ReturnType<typeof createMcpTestSetup>>,
) => {
  const evaluatorName = `mcp-eval-${nanoid()}`;
  const evaluator = await createStableLlmEvaluatorForMcpWriteTest(
    setup,
    evaluatorName,
  );
  const ruleName = `mcp-rule-${nanoid()}`;
  const rule = (await handleCreateEvaluationRule(
    {
      name: ruleName,
      evaluatorAssignments: [
        {
          evaluatorId: evaluator.id,
          variableMapping: [
            { variable: "input", source: "input" },
            { variable: "output", source: "output" },
          ],
        },
      ],
      enabled: true,
      sampling: 1,
      filter: [
        { column: "version", operator: "=", value: "1.0.0", type: "string" },
      ],
    },
    setup.context,
  )) as { id: string; name: string; sampling: number };

  return { evaluator, rule };
};

describe("MCP Write Tools", () => {
  describe("skill metadata", () => {
    const createVersion = async (
      setup: Awaited<ReturnType<typeof createMcpTestSetup>>,
      name: string,
    ) =>
      SkillVersionSchema.parse(
        await handleCreateSkillVersion(
          {
            files: [
              {
                path: "SKILL.md",
                content: `---\nname: ${name}\ndescription: Metadata test\n---\nInstructions.`,
              },
            ],
          },
          setup.context,
        ),
      );

    it("replaces tags across versions with audit logging and project isolation", async () => {
      const setup = await createMcpTestSetup();
      const name = `tags-${nanoid().toLowerCase().replace(/[_-]/g, "a")}`;
      await createVersion(setup, name);
      await handleUpdateSkillLabels(
        { name, version: 1, labels: ["production"] },
        setup.context,
      );
      const second = await createVersion(setup, name);

      await expect(
        handleUpdateSkillTags(
          { name, tags: [" support ", "support"] },
          setup.context,
        ),
      ).resolves.toMatchObject({
        id: second.id,
        version: 2,
        tags: ["support"],
        labels: ["latest"],
      });
      await expect(
        handleGetSkill({ name, version: 1 }, setup.context),
      ).resolves.toMatchObject({ tags: ["support"], labels: ["production"] });
      expect(
        await prisma.auditLog.findFirst({
          where: {
            projectId: setup.projectId,
            apiKeyId: setup.apiKeyId,
            resourceType: "skill",
            resourceId: name,
            action: "setTag",
            after: JSON.stringify(["support"]),
          },
        }),
      ).not.toBeNull();

      const otherProject = await createMcpTestSetup();
      await expect(
        handleUpdateSkillTags({ name, tags: ["other"] }, otherProject.context),
      ).rejects.toThrow("Skill not found");
      await expect(
        handleUpdateSkillTags({ name, tags: [" "] }, setup.context),
      ).rejects.toThrow();
      await expect(
        handleGetSkill({ name, version: 2 }, setup.context),
      ).resolves.toMatchObject({ tags: ["support"] });

      await handleUpdateSkillTags({ name, tags: [] }, setup.context);
      for (const version of [1, 2]) {
        await expect(
          handleGetSkill({ name, version }, setup.context),
        ).resolves.toMatchObject({ tags: [] });
      }
      expect(
        await prisma.skill.count({
          where: { projectId: setup.projectId, name },
        }),
      ).toBe(2);
    });

    it("moves production, replaces user labels, preserves latest, and audits changes", async () => {
      const setup = await createMcpTestSetup();
      const name = `labels-${nanoid().toLowerCase().replace(/[_-]/g, "a")}`;
      const first = await createVersion(setup, name);
      await handleUpdateSkillLabels(
        { name, version: 1, labels: ["production"] },
        setup.context,
      );
      const second = await createVersion(setup, name);
      await handleUpdateSkillLabels(
        { name, version: 2, labels: ["staging"] },
        setup.context,
      );

      await expect(
        handleUpdateSkillLabels(
          { name, version: 2, labels: ["production"] },
          setup.context,
        ),
      ).resolves.toMatchObject({
        id: second.id,
        labels: ["production", "latest"],
      });
      await expect(
        handleGetSkill({ name, label: "production" }, setup.context),
      ).resolves.toMatchObject({ version: 2 });
      await expect(
        handleGetSkill({ name, version: 1 }, setup.context),
      ).resolves.toMatchObject({ labels: [] });
      for (const [id, before, after] of [
        [first.id, ["production"], []],
        [second.id, ["staging", "latest"], ["production", "latest"]],
      ] as const) {
        expect(
          await prisma.auditLog.findFirst({
            where: {
              projectId: setup.projectId,
              apiKeyId: setup.apiKeyId,
              resourceId: id,
              resourceType: "skill",
              action: "setLabel",
              before: JSON.stringify(before),
              after: JSON.stringify(after),
            },
          }),
        ).not.toBeNull();
      }
      await expect(
        handleUpdateSkillLabels(
          { name, version: 2, labels: [] },
          setup.context,
        ),
      ).resolves.toMatchObject({ labels: ["latest"] });
      await expect(
        handleUpdateSkillLabels(
          { name, version: 2, labels: ["latest"] },
          setup.context,
        ),
      ).rejects.toThrow("managed by Langfuse");

      const otherProject = await createMcpTestSetup();
      await expect(
        handleUpdateSkillLabels(
          { name, version: 2, labels: ["production"] },
          otherProject.context,
        ),
      ).rejects.toThrow("Skill version not found");
    });

    it.each([Role.MEMBER, Role.ADMIN])(
      "respects protected production labels for Halo role %s",
      async (role) => {
        const setup = await createMcpTestSetup();
        const name = `protected-${nanoid().toLowerCase().replace(/[_-]/g, "a")}`;
        await createVersion(setup, name);
        await protectPromptLabel({
          projectId: setup.projectId,
          label: "production",
        });
        const { userId } = await createUserWithOrgRole({
          orgId: setup.orgId,
          role,
        });
        const { context } = await createInAppAgentMcpContext({
          projectId: setup.projectId,
          orgId: setup.orgId,
          createdByUserId: userId,
        });
        const update = handleUpdateSkillLabels(
          { name, version: 1, labels: ["production"] },
          context,
        );
        if (role === Role.MEMBER) {
          await expect(update).rejects.toThrow(
            "permission to mutate protected skill labels",
          );
          await expect(
            handleGetSkill({ name, version: 1 }, setup.context),
          ).resolves.toMatchObject({ labels: ["latest"] });
        } else {
          await expect(update).resolves.toMatchObject({
            labels: ["production", "latest"],
          });
        }
      },
    );
  });

  describe("skill creation", () => {
    it("persists audited skill versions and preserves earlier file contents", async () => {
      const setup = await createMcpTestSetup();
      const name = `mcp-skill-${nanoid().toLowerCase().replace(/[_-]/g, "a")}`;
      const markdown = `---\nname: ${name}\ndescription: A test skill\n---\nUse the reference.`;
      const input = {
        files: [
          { path: "SKILL.md", content: markdown },
          { path: "references/example.md", content: "First reference" },
        ],
        commitMessage: "Initial version",
      };

      const first = SkillVersionSchema.parse(
        await handleCreateSkillVersion(input, setup.context),
      );
      expect(first).toMatchObject({
        name,
        description: "A test skill",
        projectId: setup.projectId,
        version: 1,
        labels: ["latest"],
        commitMessage: input.commitMessage,
      });
      await verifyAuditLog({
        projectId: setup.projectId,
        apiKeyId: setup.apiKeyId,
        resourceType: "skill",
        resourceId: first.id,
        action: "create",
      });

      const second = SkillVersionSchema.parse(
        await handleCreateSkillVersion(
          { files: [{ path: "SKILL.md", content: `${markdown}\nUpdated.` }] },
          setup.context,
        ),
      );
      expect(second).toMatchObject({ name, version: 2, labels: ["latest"] });
      await expect(
        handleLoadSkill({ name, version: 1 }, setup.context),
      ).resolves.toBe(markdown);
      await expect(
        handleLoadSkill({ name, version: 2 }, setup.context),
      ).resolves.toBe(`${markdown}\nUpdated.`);
      await expect(
        handleLoadSkillResource(
          { name, version: 1, path: "references/example.md" },
          setup.context,
        ),
      ).resolves.toBe("First reference");
    });

    it("rejects invalid skill files before persisting a version", async () => {
      const setup = await createMcpTestSetup();
      await expect(
        handleCreateSkillVersion(
          { files: [{ path: "reference.md", content: "Missing root file" }] },
          setup.context,
        ),
      ).rejects.toThrow(
        "Every skill version must contain a root SKILL.md file",
      );
      expect(
        await prisma.skill.count({ where: { projectId: setup.projectId } }),
      ).toBe(0);
    });
  });

  describe("dataset tool schemas", () => {
    it("uses dataset IDs for existing dataset write addressing", () => {
      for (const schema of [
        PostDatasetItemMcpInput,
        DeleteDatasetRunMcpInput,
      ]) {
        const jsonSchema = z.toJSONSchema(schema, { unrepresentable: "any" });
        const properties = jsonSchema.properties as Record<string, unknown>;

        expect(properties).toHaveProperty("datasetId");
        expect(properties).not.toHaveProperty("datasetName");
        expect(properties).not.toHaveProperty("name");
      }
    });
  });

  describe("stable evaluator tools", () => {
    it("tests the latest saved evaluator against a project observation", async () => {
      const setup = await createMcpTestSetup();
      const evaluator = await createStableLlmEvaluatorForMcpWriteTest(setup);
      await handleUpdateEvaluator(
        {
          evaluatorId: evaluator.id,
          name: evaluator.name,
          type: "LLM_AS_JUDGE",
          prompt: "Latest evaluator prompt for {{input}}",
          outputDefinition: mcpEvalOutputDefinition,
          variableMapping: [
            { templateVariable: "input", selectedColumnId: "input" },
          ],
        },
        setup.context,
      );

      const observationId = nanoid();
      const traceId = nanoid();
      const startTime = "2026-08-11T12:00:00.000Z";
      const unifiedResult = {
        success: true as const,
        result: {
          dataType: "NUMERIC" as const,
          score: 1,
          reasoning: "passes",
        },
        interpolatedPrompt: "Latest evaluator prompt for sample input",
        model: "test-model",
        provider: "test-provider",
        executionTraceId: "execution-trace-id",
        estimatedCostUsd: null,
        durationMs: 25,
      };
      const testEvaluatorSpy = vi
        .spyOn(EvaluatorService.prototype, "testEvaluator")
        .mockResolvedValue({
          ...unifiedResult,
          variables: [{ var: "input", value: "sample input" }],
        });

      try {
        expect(testEvaluatorTool.annotations?.readOnlyHint).not.toBe(true);
        expect(testEvaluatorTool.annotations?.destructiveHint).not.toBe(true);
        expect(testEvaluatorTool.inputSchema.properties).toEqual(
          expect.objectContaining({
            evaluatorId: expect.any(Object),
            type: expect.any(Object),
            prompt: expect.any(Object),
            questions: expect.any(Object),
            sourceCode: expect.any(Object),
            observationId: expect.any(Object),
            traceId: expect.any(Object),
            startTime: expect.any(Object),
          }),
        );
        expect(
          evalsFeature.tools.some(
            ({ definition }) => definition.name === "testEvaluator",
          ),
        ).toBe(true);

        await expect(
          handleTestEvaluator(
            {
              evaluatorId: evaluator.id,
              observationId,
              traceId,
              startTime,
            } as never,
            setup.context,
          ),
        ).resolves.toEqual(unifiedResult);
        expect(testEvaluatorSpy).toHaveBeenNthCalledWith(1, {
          orgId: setup.orgId,
          projectId: setup.projectId,
          evaluatorId: evaluator.id,
          observationId,
          traceId,
          startTime: new Date(startTime),
          audit: expect.any(Object),
        });

        await expect(
          handleTestEvaluator(
            {
              type: "CODE",
              sourceCode: "return { score: 1 };",
              sourceCodeLanguage: "TYPESCRIPT",
              observationId,
              traceId,
              startTime,
            } as never,
            setup.context,
          ),
        ).resolves.toEqual(unifiedResult);
        expect(testEvaluatorSpy).toHaveBeenNthCalledWith(2, {
          orgId: setup.orgId,
          projectId: setup.projectId,
          definition: {
            type: "CODE",
            sourceCode: "return { score: 1 };",
            sourceCodeLanguage: "TYPESCRIPT",
          },
          observationId,
          traceId,
          startTime: new Date(startTime),
          audit: expect.any(Object),
        });

        await expect(
          handleTestEvaluator(
            {
              type: "DECISION_MODEL",
              questions: [
                {
                  id: "relevant",
                  type: "noul",
                  scoreName: "relevant",
                  instructions: "Determine whether the input is relevant.",
                  criteria: null,
                },
              ],
              modelConfig: {
                provider: "typesafe",
                model: "jev-latest",
              },
              variableMapping: [
                {
                  templateVariable: "input",
                  selectedColumnId: "input",
                },
              ],
              observationId,
              traceId,
              startTime,
            } as never,
            setup.context,
          ),
        ).resolves.toEqual(unifiedResult);
        expect(testEvaluatorSpy).toHaveBeenNthCalledWith(3, {
          orgId: setup.orgId,
          projectId: setup.projectId,
          definition: {
            type: "DECISION_MODEL",
            questions: [
              {
                id: "relevant",
                type: "noul",
                scoreName: "relevant",
                instructions: "Determine whether the input is relevant.",
                criteria: null,
              },
            ],
            provider: "typesafe",
            model: "jev-latest",
            vars: ["input"],
            variableMapping: [
              {
                templateVariable: "input",
                selectedColumnId: "input",
              },
            ],
          },
          observationId,
          traceId,
          startTime: new Date(startTime),
          audit: expect.any(Object),
        });

        await expect(
          handleTestEvaluator(
            { observationId, traceId, startTime } as never,
            setup.context,
          ),
        ).rejects.toThrow(
          "Provide either evaluatorId or a draft evaluator definition, but not both.",
        );
        await expect(
          handleTestEvaluator(
            {
              evaluatorId: evaluator.id,
              type: "CODE",
              sourceCode: "return { score: 1 };",
              sourceCodeLanguage: "TYPESCRIPT",
              observationId,
              traceId,
              startTime,
            } as never,
            setup.context,
          ),
        ).rejects.toThrow(
          "Provide either evaluatorId or a draft evaluator definition, but not both.",
        );
        await expect(
          handleTestEvaluator(
            {
              evaluatorId: evaluator.id,
              observationId,
              traceId,
              startTime: null,
            } as never,
            setup.context,
          ),
        ).rejects.toThrow();
      } finally {
        testEvaluatorSpy.mockRestore();
      }
    });

    it("tests an evaluator against a whole trace when observationId is omitted", async () => {
      const setup = await createMcpTestSetup();
      const traceId = nanoid();
      const startTime = "2026-08-11T12:00:00.000Z";
      const traceResult = {
        success: false as const,
        error: "Code eval dispatcher is not configured",
        durationMs: 25,
      };
      const testEvaluatorSpy = vi.spyOn(
        EvaluatorService.prototype,
        "testEvaluator",
      );
      const testEvaluatorOnTraceSpy = vi
        .spyOn(EvaluatorService.prototype, "testEvaluatorOnTrace")
        .mockResolvedValue({
          ...traceResult,
          variables: [{ var: "threads", value: [{ messages: [] }] }],
        });

      try {
        await expect(
          handleTestEvaluator(
            {
              type: "CODE",
              sourceCode: "return { score: 1 };",
              sourceCodeLanguage: "TYPESCRIPT",
              traceId,
              startTime,
            } as never,
            setup.context,
          ),
        ).resolves.toEqual(traceResult);
        expect(testEvaluatorOnTraceSpy).toHaveBeenCalledExactlyOnceWith({
          orgId: setup.orgId,
          projectId: setup.projectId,
          definition: {
            type: "CODE",
            sourceCode: "return { score: 1 };",
            sourceCodeLanguage: "TYPESCRIPT",
          },
          traceId,
          timestamp: new Date(startTime),
          audit: expect.any(Object),
        });
        expect(testEvaluatorSpy).not.toHaveBeenCalled();
      } finally {
        testEvaluatorSpy.mockRestore();
        testEvaluatorOnTraceSpy.mockRestore();
      }
    });

    describe("session mode", () => {
      const draft = {
        type: "CODE",
        sourceCode: "return { score: 1 };",
        sourceCodeLanguage: "TYPESCRIPT",
      } as const;
      const startTime = "2026-08-11T12:00:00.000Z";
      const {
        NEXT_PUBLIC_LANGFUSE_CLOUD_REGION,
        LANGFUSE_SESSION_EVALS_ENABLED_PROJECT_IDS,
      } = sharedEnv;

      const setupWithSessionEvals = async () => {
        const setup = await createMcpTestSetup();
        Object.assign(sharedEnv, {
          NEXT_PUBLIC_LANGFUSE_CLOUD_REGION: "DEV",
          LANGFUSE_SESSION_EVALS_ENABLED_PROJECT_IDS: [setup.projectId],
        });
        return setup;
      };

      afterEach(() => {
        Object.assign(sharedEnv, {
          NEXT_PUBLIC_LANGFUSE_CLOUD_REGION,
          LANGFUSE_SESSION_EVALS_ENABLED_PROJECT_IDS,
        });
        vi.restoreAllMocks();
      });

      it("tests an evaluator against a whole session when sessionId is given", async () => {
        const setup = await setupWithSessionEvals();
        const sessionId = nanoid();
        const sessionResult = {
          success: false as const,
          error: "Code eval dispatcher is not configured",
          durationMs: 25,
        };
        const testEvaluatorOnSessionSpy = vi
          .spyOn(EvaluatorService.prototype, "testEvaluatorOnSession")
          .mockResolvedValue({
            ...sessionResult,
            variables: [{ var: "threads", value: [{ messages: [] }] }],
          });

        await expect(
          handleTestEvaluator(
            { ...draft, sessionId, startTime } as never,
            setup.context,
          ),
        ).resolves.toEqual(sessionResult);
        expect(testEvaluatorOnSessionSpy).toHaveBeenCalledExactlyOnceWith({
          orgId: setup.orgId,
          projectId: setup.projectId,
          definition: draft,
          sessionId,
          timestamp: new Date(startTime),
          audit: expect.any(Object),
        });
      });

      it.each([
        {
          name: "both a trace and a session",
          target: { traceId: "trace", sessionId: "session" },
          message: "Provide either traceId or sessionId, but not both.",
        },
        {
          name: "neither a trace nor a session",
          target: {},
          message: "Provide either traceId or sessionId, but not both.",
        },
        {
          name: "an observation in a session",
          target: { observationId: "observation", sessionId: "session" },
          message: "observationId requires traceId.",
        },
      ])("rejects $name", async ({ target, message }) => {
        const { context } = await setupWithSessionEvals();
        await expect(
          handleTestEvaluator(
            { ...draft, ...target, startTime } as never,
            context,
          ),
        ).rejects.toThrow(message);
      });

      it("requires sessions:read and a project with session evals", async () => {
        const { context, orgId, projectId } = await setupWithSessionEvals();
        const sessionTest = { ...draft, sessionId: "session", startTime };

        await expect(
          handleTestEvaluator(sessionTest as never, {
            ...context,
            auth: mockAuthContext({
              orgId,
              projectId,
              actions: ["evaluator:CUD"],
            }),
          }),
        ).rejects.toThrow("sessions:read");

        Object.assign(sharedEnv, {
          NEXT_PUBLIC_LANGFUSE_CLOUD_REGION: undefined,
        });
        await expect(
          handleTestEvaluator(sessionTest as never, context),
        ).rejects.toThrow(
          "Session evaluations are not available for this project.",
        );
      });

      // Some CI runs skip the events tables setup.
      it
        .skipIf(env.LANGFUSE_MIGRATION_V4_ALLOW_PREVIEW_OPT_IN !== "true")
        .each(["observation", "trace", "session"] as const)(
        "records an audit log and an access event for a test on one %s",
        async (resourceType) => {
          const { context, orgId, projectId, apiKeyId } =
            await setupWithSessionEvals();
          const sessionId = nanoid();
          const now = Date.now();
          const [first, second] = [now - 60_000, now - 30_000].map((time) =>
            createEvent({
              project_id: projectId,
              session_id: sessionId,
              start_time: time * 1000,
              input: "Please refund order 4711.",
              output: "The refund is on its way.",
            }),
          );
          await createEventsCh([first!, second!]);
          const firstRefs = [
            `observation:${first!.id}`,
            `trace:${first!.trace_id}`,
          ];
          const { target, resourceId, resourceRefs } = {
            observation: {
              target: { observationId: first!.id, traceId: first!.trace_id },
              resourceId: first!.id,
              resourceRefs: [...firstRefs, `session:${sessionId}`],
            },
            trace: {
              target: { traceId: first!.trace_id },
              resourceId: first!.trace_id,
              resourceRefs: firstRefs,
            },
            session: {
              target: { sessionId },
              resourceId: sessionId,
              resourceRefs: [
                `session:${sessionId}`,
                ...firstRefs,
                `observation:${second!.id}`,
                `trace:${second!.trace_id}`,
              ],
            },
          }[resourceType];
          const testStart = new Date(now - 60_000).toISOString();

          await expect(
            handleTestEvaluator(
              {
                type: "CODE",
                sourceCodeLanguage: "TYPESCRIPT",
                sourceCode:
                  'function evaluate() { return { scores: [{ name: "ok", value: 1, dataType: "NUMERIC" }] }; }',
                ...target,
                startTime: testStart,
              } as never,
              {
                ...context,
                plan: "cloud:enterprise",
                accessAuditLogEnabled: true,
              },
            ),
          ).resolves.toMatchObject({ success: true });

          expect(
            await prisma.auditLog.findMany({
              where: { projectId, action: "testEvaluator" },
            }),
          ).toEqual([
            expect.objectContaining({
              resourceType,
              resourceId,
              apiKeyId,
              after: JSON.stringify({ success: true }),
            }),
          ]);
          const accessEvents = await prisma.auditLogStaging.findMany({
            where: {
              AND: [
                { payload: { path: ["orgId"], equals: orgId } },
                { payload: { path: ["kind"], equals: "access" } },
              ],
            },
          });
          expect(accessEvents).toHaveLength(1);
          const payload = accessEvents[0]!.payload as {
            params: string;
            resourceRefs: string[];
          };
          expect(payload).toMatchObject({
            route: "testEvaluator",
            surface: "mcp",
            action: "read",
            resourceType,
            resourceId,
          });
          expect(payload.resourceRefs.toSorted()).toEqual(
            resourceRefs.toSorted(),
          );
          expect(JSON.parse(payload.params)).toEqual({
            ...target,
            startTime: testStart,
          });
        },
      );
    });

    it("documents required evaluator inputs with an example that validates", () => {
      for (const [tool, schema] of [
        [createEvaluatorTool, McpEvaluatorInput],
        [updateEvaluatorTool, McpUpdateEvaluatorInput],
      ] as const) {
        const properties = tool.inputSchema.properties as Record<
          string,
          { description?: string }
        >;
        for (const field of tool.inputSchema.required ?? []) {
          expect(properties[field]?.description, field).toBeTruthy();
        }

        const example = tool.description.match(/Example[^{]*(\{.*\})\.$/)?.[1];
        expect(example, tool.name).toBeDefined();
        expect(schema.safeParse(JSON.parse(example!)).error).toBeUndefined();
      }
    });

    it("creates and versions an evaluator by stable id", async () => {
      const setup = await createMcpTestSetup();
      verifyToolAnnotations(createEvaluatorTool, { destructiveHint: true });
      verifyToolAnnotations(updateEvaluatorTool, { destructiveHint: true });
      const evaluator = await createStableLlmEvaluatorForMcpWriteTest(setup);

      const updatedEvaluator = (await handleUpdateEvaluator(
        {
          evaluatorId: evaluator.id,
          name: evaluator.name,
          type: "LLM_AS_JUDGE",
          prompt: "Judge {{input}} very strictly",
          outputDefinition: mcpEvalOutputDefinition,
        },
        setup.context,
      )) as { id: string; versions: Array<{ version: number }> };

      expect(updatedEvaluator).toMatchObject({ id: evaluator.id });
      expect(updatedEvaluator.versions).toEqual([
        expect.objectContaining({ version: 2 }),
      ]);
    });

    it("rejects mappings when creating or updating code evaluators", async () => {
      const { context } = await createMcpTestSetup();

      await expect(
        handleCreateEvaluator(
          {
            name: `mcp-code-eval-${nanoid()}`,
            type: "CODE",
            sourceCode: "export function evaluate() { return { score: 1 }; }",
            sourceCodeLanguage: "TYPESCRIPT",
            variableMapping: [
              { templateVariable: "input", selectedColumnId: "input" },
            ],
          },
          context,
        ),
      ).rejects.toThrow(
        "Code evaluator mappings are managed by Langfuse and cannot be provided.",
      );

      const evaluator = (await handleCreateEvaluator(
        {
          name: `mcp-code-eval-${nanoid()}`,
          type: "CODE",
          sourceCode: "export function evaluate() { return { score: 1 }; }",
          sourceCodeLanguage: "TYPESCRIPT",
        },
        context,
      )) as { id: string; name: string };

      await expect(
        handleUpdateEvaluator(
          {
            evaluatorId: evaluator.id,
            name: evaluator.name,
            type: "CODE",
            sourceCode: "export function evaluate() { return { score: 0 }; }",
            sourceCodeLanguage: "TYPESCRIPT",
            variableMapping: [
              { templateVariable: "output", selectedColumnId: "output" },
            ],
          },
          context,
        ),
      ).rejects.toThrow(
        "Code evaluator mappings are managed by Langfuse and cannot be provided.",
      );
    });
  });

  describe("createEvaluationRule tool", () => {
    it("addresses project evaluators by stable id", () => {
      const properties = createEvaluationRuleTool.inputSchema.properties;

      expect(properties).toHaveProperty("evaluatorAssignments");
      expect(properties).not.toHaveProperty("evaluatorId");
      expect(properties).not.toHaveProperty("evaluator");
    });

    it("creates a rule with multiple evaluators created through MCP", async () => {
      const setup = await createMcpTestSetup();
      const evaluatorName = `duplicate-name-evaluator-${nanoid()}`;
      const [firstEvaluator, secondEvaluator] = await Promise.all([
        createStableLlmEvaluatorForMcpWriteTest(setup, evaluatorName),
        createStableLlmEvaluatorForMcpWriteTest(setup, evaluatorName),
      ]);

      const rule = (await handleCreateEvaluationRule(
        {
          name: `mcp-stable-rule-${nanoid()}`,
          evaluatorAssignments: [
            {
              evaluatorId: firstEvaluator.id,
              variableMapping: [
                { variable: "input", source: "input" },
                { variable: "output", source: "output" },
              ],
            },
            { evaluatorId: secondEvaluator.id },
          ],
          enabled: true,
          sampling: 1,
          filter: [],
        },
        setup.context,
      )) as {
        id: string;
        evaluators: Array<{
          evaluatorId: string;
          variableMapping: unknown;
        }>;
      };

      expect(rule).toMatchObject({
        enabled: true,
        evaluators: expect.arrayContaining([
          expect.objectContaining({
            evaluatorId: firstEvaluator.id,
            variableMapping: [
              { variable: "input", source: "input" },
              { variable: "output", source: "output" },
            ],
          }),
          expect.objectContaining({
            evaluatorId: secondEvaluator.id,
            variableMapping: null,
          }),
        ]),
      });
      await expect(
        prisma.evaluationRuleEvaluatorAssignment.count({
          where: {
            projectId: setup.projectId,
            evaluationRuleId: rule.id,
          },
        }),
      ).resolves.toBe(2);
    });

    it("rejects an evaluator id from another project", async () => {
      const setup = await createMcpTestSetup();
      const otherSetup = await createMcpTestSetup();
      const evaluator =
        await createStableLlmEvaluatorForMcpWriteTest(otherSetup);

      await expect(
        handleCreateEvaluationRule(
          {
            name: `cross-project-rule-${nanoid()}`,
            evaluatorAssignments: [{ evaluatorId: evaluator.id }],
            enabled: true,
            sampling: 1,
            filter: [],
          },
          setup.context,
        ),
      ).rejects.toThrow(/not found/i);
    });

    it("rejects unsupported filters without creating a rule", async () => {
      const setup = await createMcpTestSetup();
      const evaluator = await createStableLlmEvaluatorForMcpWriteTest(setup);

      await expect(
        handleCreateEvaluationRule(
          {
            name: `invalid-filter-rule-${nanoid()}`,
            evaluatorAssignments: [{ evaluatorId: evaluator.id }],
            enabled: true,
            sampling: 1,
            filter: [
              {
                column: "totalCost",
                type: "number",
                operator: ">",
                value: 0.01,
              },
            ],
          },
          setup.context,
        ),
      ).rejects.toThrow('Filter column "totalCost" is not supported');
      await expect(
        prisma.evaluationRule.count({
          where: { projectId: setup.projectId },
        }),
      ).resolves.toBe(0);
    });

    it("should create an evaluation rule and audit the write", async () => {
      const setup = await createMcpTestSetup();
      const { projectId, apiKeyId } = setup;

      const { rule } = await createLlmEvaluationRuleForMcpWriteTest(setup);

      expect(rule).toMatchObject({ sampling: 1 });
      await expect(
        verifyAuditLog({
          projectId,
          apiKeyId,
          resourceType: "job",
          resourceId: rule.id,
          action: "create",
        }),
      ).resolves.toMatchObject({ resourceId: rule.id, action: "create" });
    });

    it("should create a code evaluation rule without mapping", async () => {
      const { context } = await createMcpTestSetup();
      const evaluatorName = `mcp-code-eval-${nanoid()}`;

      const evaluator = (await handleCreateEvaluator(
        {
          name: evaluatorName,
          type: "CODE",
          sourceCode: "export function evaluate() { return { score: 1 }; }",
          sourceCodeLanguage: "TYPESCRIPT",
        },
        context,
      )) as { id: string };

      const rule = (await handleCreateEvaluationRule(
        {
          name: `mcp-code-rule-${nanoid()}`,
          evaluatorAssignments: [{ evaluatorId: evaluator.id }],
          enabled: true,
          sampling: 1,
          filter: [],
        },
        context,
      )) as { id: string };
      expect(rule.id).toBeDefined();
      await expect(
        prisma.evaluationRuleEvaluatorAssignment.findFirst({
          where: {
            evaluationRuleId: rule.id,
            evaluatorId: evaluator.id,
          },
        }),
      ).resolves.toMatchObject({
        variableMapping: null,
      });
    });

    it("should reject mappings for code evaluation rules", async () => {
      const { context } = await createMcpTestSetup();
      const evaluator = (await handleCreateEvaluator(
        {
          name: `mcp-code-eval-${nanoid()}`,
          type: "CODE",
          sourceCode: "export function evaluate() { return { score: 1 }; }",
          sourceCodeLanguage: "TYPESCRIPT",
        },
        context,
      )) as { id: string };

      await expect(
        handleCreateEvaluationRule(
          {
            name: `mcp-code-rule-${nanoid()}`,
            evaluatorAssignments: [
              {
                evaluatorId: evaluator.id,
                variableMapping: [{ variable: "output", source: "output" }],
              },
            ],
            enabled: true,
            sampling: 1,
            filter: [],
          },
          context,
        ),
      ).rejects.toThrow(
        "Code evaluator mappings are managed by Langfuse and cannot be provided.",
      );
    });

    it("creates, lists, and updates trace rules whose mappings read threads", async () => {
      const setup = await createMcpTestSetup();
      const { evaluator, rule: observationRule } =
        await createLlmEvaluationRuleForMcpWriteTest(setup);
      const threadsMapping = [
        {
          variable: "input",
          source: "threads" as const,
          jsonPath: "$[0].messages",
        },
        {
          variable: "output",
          source: "threads" as const,
          jsonPath: "$[-1:].messages",
        },
      ];

      const traceRule = (await handleCreateEvaluationRule(
        {
          name: `mcp-trace-rule-${nanoid()}`,
          target: "trace",
          evaluatorAssignments: [
            { evaluatorId: evaluator.id, variableMapping: threadsMapping },
          ],
          enabled: true,
          sampling: 1,
          filter: [
            {
              column: "environment",
              operator: "=",
              value: "production",
              type: "string",
            },
          ],
        },
        setup.context,
      )) as { id: string };

      expect(traceRule).toMatchObject({
        target: "trace",
        evaluators: [
          { evaluatorId: evaluator.id, variableMapping: threadsMapping },
        ],
      });
      await expect(
        prisma.evaluationRule.findUniqueOrThrow({
          where: { id: traceRule.id },
          select: { targetObject: true },
        }),
      ).resolves.toEqual({ targetObject: EvalTargetObject.TRACE_TRANSCRIPT });

      const listedIds = async (target: "observation" | "trace") =>
        (
          (await handleListEvaluationRules(
            { page: 1, limit: 50, target },
            setup.context,
          )) as { data: Array<{ id: string }> }
        ).data.map(({ id }) => id);
      await expect(listedIds("trace")).resolves.toEqual([traceRule.id]);
      await expect(listedIds("observation")).resolves.toEqual([
        observationRule.id,
      ]);

      await expect(
        handleUpdateEvaluationRule(
          {
            evaluationRuleId: traceRule.id,
            sampling: 0.5,
            evaluatorAssignments: [
              {
                evaluatorId: evaluator.id,
                variableMapping: [
                  { variable: "input", source: "threads" },
                  { variable: "output", source: "threads" },
                ],
              },
            ],
          },
          setup.context,
        ),
      ).resolves.toMatchObject({
        id: traceRule.id,
        target: "trace",
        sampling: 0.5,
      });
    });

    it("includes trace rules in evaluator references", async () => {
      const setup = await createMcpTestSetup();
      const { evaluator, rule: observationRule } =
        await createLlmEvaluationRuleForMcpWriteTest(setup);
      const traceRule = (await handleCreateEvaluationRule(
        {
          name: `mcp-trace-rule-${nanoid()}`,
          target: "trace",
          evaluatorAssignments: [
            {
              evaluatorId: evaluator.id,
              variableMapping: [
                { variable: "input", source: "threads" },
                { variable: "output", source: "threads" },
              ],
            },
          ],
          enabled: true,
          sampling: 1,
        },
        setup.context,
      )) as { id: string };
      const expectedReferences = expect.arrayContaining([
        expect.objectContaining({
          evaluationRule: { id: traceRule.id, target: "trace" },
        }),
        expect.objectContaining({
          evaluationRule: { id: observationRule.id, target: "observation" },
        }),
      ]);

      const fetched = await handleGetEvaluator(
        { evaluatorId: evaluator.id },
        setup.context,
      );
      expect(fetched).toMatchObject({ assignments: expectedReferences });
      expect(JSON.stringify(fetched)).not.toContain(
        EvalTargetObject.TRACE_TRANSCRIPT,
      );

      const listed = (await handleListEvaluators(
        { page: 1, limit: 50 },
        setup.context,
      )) as { data: Array<{ id: string; assignedRuleIds: string[] }> };
      expect(
        listed.data.find(({ id }) => id === evaluator.id)?.assignedRuleIds,
      ).toEqual(expect.arrayContaining([traceRule.id, observationRule.id]));

      const updated = await handleUpdateEvaluator(
        {
          evaluatorId: evaluator.id,
          name: `${evaluator.name}-renamed`,
          type: "LLM_AS_JUDGE",
          prompt: "Judge {{input}} against {{output}}",
          outputDefinition: mcpEvalOutputDefinition,
          variableMapping: [
            { templateVariable: "input", selectedColumnId: "input" },
            { templateVariable: "output", selectedColumnId: "output" },
          ],
        },
        setup.context,
      );
      expect(updated).toMatchObject({ assignments: expectedReferences });
      expect(JSON.stringify(updated)).not.toContain(
        EvalTargetObject.TRACE_TRANSCRIPT,
      );
    });

    it("rejects trace rules in legacy write mode", async () => {
      const setup = await createMcpTestSetup();
      const { evaluator } = await createLlmEvaluationRuleForMcpWriteTest(setup);
      const previousWriteMode = env.LANGFUSE_MIGRATION_V4_WRITE_MODE;
      Object.assign(env, { LANGFUSE_MIGRATION_V4_WRITE_MODE: "legacy" });
      try {
        await expect(
          handleCreateEvaluationRule(
            {
              name: `mcp-legacy-trace-rule-${nanoid()}`,
              target: "trace",
              evaluatorAssignments: [
                {
                  evaluatorId: evaluator.id,
                  variableMapping: [
                    { variable: "input", source: "threads" },
                    { variable: "output", source: "threads" },
                  ],
                },
              ],
              enabled: true,
              sampling: 1,
            },
            setup.context,
          ),
        ).rejects.toThrow("LANGFUSE_MIGRATION_V4_WRITE_MODE=legacy");
      } finally {
        Object.assign(env, {
          LANGFUSE_MIGRATION_V4_WRITE_MODE: previousWriteMode,
        });
      }
      await expect(
        prisma.evaluationRule.count({
          where: {
            projectId: setup.projectId,
            targetObject: EvalTargetObject.TRACE_TRANSCRIPT,
          },
        }),
      ).resolves.toBe(0);
    });
  });

  describe("updateEvaluationRule tool", () => {
    it("should update an evaluation rule and audit the write", async () => {
      const setup = await createMcpTestSetup();
      const { projectId, apiKeyId } = setup;
      const { rule } = await createLlmEvaluationRuleForMcpWriteTest(setup);

      await expect(
        handleUpdateEvaluationRule(
          { evaluationRuleId: rule.id, sampling: 0.5 },
          setup.context,
        ),
      ).resolves.toMatchObject({ id: rule.id, sampling: 0.5 });
      await expect(
        verifyAuditLog({
          projectId,
          apiKeyId,
          resourceType: "job",
          resourceId: rule.id,
          action: "update",
        }),
      ).resolves.toMatchObject({ resourceId: rule.id, action: "update" });
    });
  });

  describe("evaluation rule evaluator assignment tools", () => {
    it("attaches and detaches a stable evaluator and audits both writes", async () => {
      const setup = await createMcpTestSetup();
      const { rule } = await createLlmEvaluationRuleForMcpWriteTest(setup);
      const evaluator = await createStableLlmEvaluatorForMcpWriteTest(setup);
      const input = {
        evaluationRuleId: rule.id,
        evaluatorId: evaluator.id,
      };

      await expect(
        handleAttachEvaluatorToEvaluationRule(input, setup.context),
      ).resolves.toEqual(input);
      await expect(
        prisma.evaluationRuleEvaluatorAssignment.findUnique({
          where: {
            evaluationRuleId_evaluatorId: {
              evaluationRuleId: rule.id,
              evaluatorId: evaluator.id,
            },
          },
        }),
      ).resolves.toMatchObject({ variableMapping: null });

      await expect(
        handleDetachEvaluatorFromEvaluationRule(input, setup.context),
      ).resolves.toEqual(input);
      await expect(
        prisma.evaluationRuleEvaluatorAssignment.findUnique({
          where: {
            evaluationRuleId_evaluatorId: {
              evaluationRuleId: rule.id,
              evaluatorId: evaluator.id,
            },
          },
        }),
      ).resolves.toBeNull();
      await expect(
        verifyAuditLog({
          projectId: setup.projectId,
          apiKeyId: setup.apiKeyId,
          resourceType: "job",
          resourceId: rule.id,
          action: "update",
        }),
      ).resolves.toMatchObject({ resourceId: rule.id, action: "update" });
    });
  });

  describe("deleteEvaluationRule tool", () => {
    it("should delete an evaluation rule and audit the write", async () => {
      const setup = await createMcpTestSetup();
      const { projectId, apiKeyId } = setup;
      const { rule } = await createLlmEvaluationRuleForMcpWriteTest(setup);

      await expect(
        handleDeleteEvaluationRule(
          { evaluationRuleId: rule.id },
          setup.context,
        ),
      ).resolves.toEqual({ message: "Evaluation rule successfully deleted" });
      await expect(
        verifyAuditLog({
          projectId,
          apiKeyId,
          resourceType: "job",
          resourceId: rule.id,
          action: "delete",
        }),
      ).resolves.toMatchObject({ resourceId: rule.id, action: "delete" });

      await expect(
        handleGetEvaluationRule({ evaluationRuleId: rule.id }, setup.context),
      ).rejects.toThrow();
    });
  });

  describe("session rules", () => {
    it("rejects changes, skips them in lists and allows deletes", async () => {
      const setup = await createMcpTestSetup();
      const evaluator = await createStableLlmEvaluatorForMcpWriteTest(setup);
      const sessionRule = await prisma.evaluationRule.create({
        data: {
          projectId: setup.projectId,
          name: `mcp-session-rule-${nanoid()}`,
          targetObject: EvalTargetObject.SESSION_TRANSCRIPT,
          status: "INACTIVE",
          filter: [],
          sampling: 1,
          delay: 0,
          timeScope: ["NEW"],
        },
      });
      const sessionRuleError = {
        httpCode: 400,
        message:
          "Session rules can't be changed through the public API or MCP yet. Use the Langfuse UI.",
      };
      const assignment = {
        evaluationRuleId: sessionRule.id,
        evaluatorId: evaluator.id,
      };

      await expect(
        handleUpdateEvaluationRule(
          { evaluationRuleId: sessionRule.id, sampling: 0.5 },
          setup.context,
        ),
      ).rejects.toMatchObject(sessionRuleError);
      await expect(
        handleAttachEvaluatorToEvaluationRule(assignment, setup.context),
      ).rejects.toMatchObject(sessionRuleError);
      await expect(
        handleDetachEvaluatorFromEvaluationRule(assignment, setup.context),
      ).rejects.toMatchObject(sessionRuleError);
      await expect(
        prisma.evaluationRule.findUniqueOrThrow({
          where: { id: sessionRule.id },
          include: { assignments: true },
        }),
      ).resolves.toEqual({ ...sessionRule, assignments: [] });

      const fetched = await handleGetEvaluationRule(
        { evaluationRuleId: sessionRule.id },
        setup.context,
      );
      expect(fetched).toMatchObject({ id: sessionRule.id });
      expect(fetched).toEqual(
        expect.not.objectContaining({ target: expect.anything() }),
      );

      await expect(
        handleListEvaluationRules({ page: 1, limit: 50 }, setup.context),
      ).resolves.toMatchObject({ data: [], meta: { totalItems: 0 } });

      await expect(
        handleDeleteEvaluationRule(
          { evaluationRuleId: sessionRule.id },
          setup.context,
        ),
      ).resolves.toEqual({ message: "Evaluation rule successfully deleted" });
    });
  });

  describe("runBatchEvaluation tool", () => {
    const mutableEnv = env as unknown as {
      LANGFUSE_MIGRATION_V4_ALLOW_PREVIEW_OPT_IN: "true" | "false";
    };
    const originalPreviewOptIn =
      mutableEnv.LANGFUSE_MIGRATION_V4_ALLOW_PREVIEW_OPT_IN;

    beforeEach(() => {
      mutableEnv.LANGFUSE_MIGRATION_V4_ALLOW_PREVIEW_OPT_IN = "true";
      queueMocks.batchActionQueueAdd.mockReset();
    });

    afterAll(() => {
      mutableEnv.LANGFUSE_MIGRATION_V4_ALLOW_PREVIEW_OPT_IN =
        originalPreviewOptIn;
    });

    it("queues an evaluator v2 batch action attributed to the API key", async () => {
      const setup = await createMcpTestSetup();
      const { projectId, apiKeyId } = setup;
      const evaluator = await createStableLlmEvaluatorForMcpWriteTest(setup);

      const { id } = (await handleRunBatchEvaluation(
        {
          evaluatorIds: [evaluator.id],
          filter: [{ column: "tags", operator: "all of", value: ["prod"] }],
          sampling: 0.5,
          rowLimit: 100,
        } as never,
        setup.context,
      )) as { id: string };

      const query = {
        filter: [
          {
            column: "traceTags",
            type: "arrayOptions",
            operator: "all of",
            value: ["prod"],
          },
        ],
        orderBy: null,
      };
      await expect(
        prisma.batchAction.findUniqueOrThrow({ where: { id, projectId } }),
      ).resolves.toMatchObject({
        userId: apiKeyId,
        actionType: "observation-run-batched-evaluation",
        status: "QUEUED",
        query,
        config: {
          evaluatorIds: [evaluator.id],
          evalVersion: "v2",
          sampling: 0.5,
          rowLimit: 100,
        },
      });
      expect(queueMocks.batchActionQueueAdd).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          payload: expect.objectContaining({
            batchActionId: id,
            projectId,
            query,
            evaluatorIds: [evaluator.id],
            evalVersion: "v2",
          }),
        }),
        { jobId: id },
      );
      await expect(
        prisma.auditLog.findFirst({
          where: {
            projectId,
            apiKeyId,
            resourceType: "batchAction",
            resourceId: id,
          },
        }),
      ).resolves.toMatchObject({
        action: "observation-run-batched-evaluation",
      });
    });

    it("bounds the selection by the time range and the plan's data-access window", async () => {
      const setup = await createMcpTestSetup();
      const evaluator = await createStableLlmEvaluatorForMcpWriteTest(setup);
      const fromStartTime = "2020-01-01T00:00:00.000Z";
      const toStartTime = "2020-01-15T00:00:00.000Z";

      const { id } = (await handleRunBatchEvaluation(
        { evaluatorIds: [evaluator.id], fromStartTime, toStartTime } as never,
        { ...setup.context, plan: "cloud:hobby" },
      )) as { id: string };

      const { query } = await prisma.batchAction.findUniqueOrThrow({
        where: { id, projectId: setup.projectId },
      });
      const filter = (query as { filter: Array<Record<string, unknown>> })
        .filter;
      expect(filter.slice(0, 2)).toEqual([
        {
          type: "datetime",
          column: "startTime",
          operator: ">=",
          value: fromStartTime,
        },
        {
          type: "datetime",
          column: "startTime",
          operator: "<",
          value: toStartTime,
        },
      ]);
      const accessFloor = filter[2];
      expect(accessFloor).toMatchObject({
        type: "datetime",
        column: "startTime",
        operator: ">=",
      });
      const floorAgeDays =
        (Date.now() - new Date(accessFloor.value as string).getTime()) /
        (24 * 60 * 60 * 1000);
      expect(floorAgeDays).toBeCloseTo(30, 1);
    });

    it("rejects full-text filters, which batch queries cannot carry", async () => {
      const setup = await createMcpTestSetup();
      const evaluator = await createStableLlmEvaluatorForMcpWriteTest(setup);

      await expect(
        handleRunBatchEvaluation(
          {
            evaluatorIds: [evaluator.id],
            filter: [{ column: "input", operator: "matches", value: "refund" }],
          } as never,
          setup.context,
        ),
      ).rejects.toMatchObject({
        name: "ZodError",
        issues: expect.arrayContaining([
          expect.objectContaining({ path: ["filter", 0, "operator"] }),
        ]),
      });
      expect(queueMocks.batchActionQueueAdd).not.toHaveBeenCalled();
    });
  });

  describe("deleteEvaluator tool", () => {
    it("should delete an evaluator and audit the write", async () => {
      const setup = await createMcpTestSetup();
      const { projectId, apiKeyId } = setup;
      const evaluator = await createStableLlmEvaluatorForMcpWriteTest(setup);

      await expect(
        handleDeleteEvaluator({ evaluatorId: evaluator.id }, setup.context),
      ).resolves.toEqual({ message: "Evaluator successfully deleted" });
      await expect(
        verifyAuditLog({
          projectId,
          apiKeyId,
          resourceType: "evalTemplate",
          resourceId: evaluator.id,
          action: "delete",
        }),
      ).resolves.toMatchObject({ resourceId: evaluator.id, action: "delete" });

      await expect(
        prisma.evaluator.findUnique({ where: { id: evaluator.id } }),
      ).resolves.toBeNull();
    });

    it("should reject an evaluator id from another project", async () => {
      const setup = await createMcpTestSetup();
      const otherSetup = await createMcpTestSetup();
      const evaluator =
        await createStableLlmEvaluatorForMcpWriteTest(otherSetup);

      await expect(
        handleDeleteEvaluator({ evaluatorId: evaluator.id }, setup.context),
      ).rejects.toThrow(/not found/i);

      await expect(
        prisma.evaluator.findUnique({ where: { id: evaluator.id } }),
      ).resolves.not.toBeNull();
    });
  });

  describe("default evaluation model tools", () => {
    const originalWhitelistedHosts =
      sharedEnv.LANGFUSE_LLM_CONNECTION_WHITELISTED_HOST;
    const originalWhitelistedIps =
      sharedEnv.LANGFUSE_LLM_CONNECTION_WHITELISTED_IPS;
    const originalCloudRegion = sharedEnv.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION;
    let llmServer: ReturnType<typeof createServer>;
    let llmServerUrl: string;
    let llmServerRequests = 0;

    beforeAll(async () => {
      sharedEnv.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = undefined;
      sharedEnv.LANGFUSE_LLM_CONNECTION_WHITELISTED_HOST = ["127.0.0.1"];
      sharedEnv.LANGFUSE_LLM_CONNECTION_WHITELISTED_IPS = ["127.0.0.1"];
      // Answers the test call that validates a model before it is saved.
      llmServer = createServer((req, res) => {
        llmServerRequests += 1;
        req.resume();
        req.on("end", () => {
          res.setHeader("content-type", "application/json");
          res.end(
            JSON.stringify({
              id: "chatcmpl-test",
              object: "chat.completion",
              created: 1,
              model: "gpt-4o-mini",
              choices: [
                {
                  index: 0,
                  message: {
                    role: "assistant",
                    content: JSON.stringify({ score: "1", reasoning: "ok" }),
                  },
                  finish_reason: "stop",
                },
              ],
            }),
          );
        });
      });
      await new Promise<void>((resolve) =>
        llmServer.listen(0, "127.0.0.1", resolve),
      );
      llmServerUrl = `http://127.0.0.1:${(llmServer.address() as AddressInfo).port}/v1`;
    });

    afterAll(async () => {
      sharedEnv.LANGFUSE_LLM_CONNECTION_WHITELISTED_HOST =
        originalWhitelistedHosts;
      sharedEnv.LANGFUSE_LLM_CONNECTION_WHITELISTED_IPS =
        originalWhitelistedIps;
      sharedEnv.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = originalCloudRegion;
      await new Promise<void>((resolve, reject) =>
        llmServer.close((err) => (err ? reject(err) : resolve())),
      );
    });

    it("should mark read and write annotations", () => {
      verifyToolAnnotations(getDefaultEvaluationModelTool, {
        readOnlyHint: true,
      });
      verifyToolAnnotations(setDefaultEvaluationModelTool, {
        destructiveHint: true,
      });
      verifyToolAnnotations(deleteDefaultEvaluationModelTool, {
        destructiveHint: true,
      });
    });

    it("should set, read, and delete the default model, pausing and resuming dependent evaluators", async () => {
      const setup = await createMcpTestSetup();
      const { projectId, apiKeyId } = setup;
      const provider = `mcp-openai-${nanoid()}`;
      await prisma.llmApiKeys.create({
        data: {
          projectId,
          provider,
          adapter: LLMAdapter.OpenAI,
          secretKey: encrypt("test-secret"),
          displaySecretKey: "...cret",
          baseURL: llmServerUrl,
          customModels: [],
          withDefaultModels: true,
          extraHeaderKeys: [],
        },
      });
      const evaluator = await createStableLlmEvaluatorForMcpWriteTest(setup);

      await expect(
        handleGetDefaultEvaluationModel({}, setup.context),
      ).resolves.toEqual({ defaultModel: null });

      const created = (await handleSetDefaultEvaluationModel(
        { provider, model: "gpt-4o-mini", modelParams: { temperature: 0 } },
        setup.context,
      )) as { id: string };
      await expect(
        verifyAuditLog({
          projectId,
          apiKeyId,
          resourceType: "defaultLlmModel",
          resourceId: created.id,
          action: "create",
        }),
      ).resolves.toMatchObject({ resourceId: created.id });
      await expect(
        handleGetDefaultEvaluationModel({}, setup.context),
      ).resolves.toMatchObject({
        defaultModel: {
          provider,
          model: "gpt-4o-mini",
          modelParams: { temperature: 0 },
        },
      });

      await handleSetDefaultEvaluationModel(
        { provider, model: "gpt-4.1-mini" },
        setup.context,
      );
      await expect(
        verifyAuditLog({
          projectId,
          apiKeyId,
          resourceType: "defaultLlmModel",
          resourceId: created.id,
          action: "update",
        }),
      ).resolves.toMatchObject({ resourceId: created.id });
      const replaced = await prisma.defaultLlmModel.findUniqueOrThrow({
        where: { projectId },
      });
      expect(replaced.model).toBe("gpt-4.1-mini");
      expect(replaced.modelParams).toEqual({});

      await expect(
        handleDeleteDefaultEvaluationModel({}, setup.context),
      ).resolves.toEqual({
        message: "Default evaluation model successfully deleted",
      });
      await expect(
        verifyAuditLog({
          projectId,
          apiKeyId,
          resourceType: "defaultLlmModel",
          resourceId: created.id,
          action: "delete",
        }),
      ).resolves.toMatchObject({ resourceId: created.id });
      await expect(
        prisma.evaluator.findUniqueOrThrow({ where: { id: evaluator.id } }),
      ).resolves.toMatchObject({
        blockReason: EvaluatorBlockReason.DEFAULT_EVAL_MODEL_MISSING,
      });
      await expect(
        handleDeleteDefaultEvaluationModel({}, setup.context),
      ).rejects.toThrow("Default evaluation model not found");

      await handleSetDefaultEvaluationModel(
        { provider, model: "gpt-4o-mini" },
        setup.context,
      );
      await expect(
        prisma.evaluator.findUniqueOrThrow({ where: { id: evaluator.id } }),
      ).resolves.toMatchObject({ blockedAt: null, blockReason: null });
    });

    it("should reject invalid model params and providers without an LLM connection", async () => {
      const setup = await createMcpTestSetup();
      const provider = `missing-${nanoid()}`;

      await expect(
        handleSetDefaultEvaluationModel(
          {
            provider,
            model: "gpt-4o-mini",
            modelParams: {
              providerOptions: { openai: { reasoningEffort: null } },
            },
          },
          setup.context,
        ),
      ).rejects.toThrow(/Invalid model params/);
      await expect(
        handleSetDefaultEvaluationModel(
          { provider, model: "gpt-4o-mini" },
          setup.context,
        ),
      ).rejects.toThrow(`API key for provider ${provider}`);
      await expect(
        prisma.defaultLlmModel.findUnique({
          where: { projectId: setup.projectId },
        }),
      ).resolves.toBeNull();
    });

    it("should deny setting and deleting the default model to a key without evalDefaultModel:CUD", async () => {
      const mutableEnv = env as unknown as {
        LANGFUSE_MIGRATION_V4_ALLOW_PREVIEW_OPT_IN: "true" | "false";
      };
      const originalPreviewOptIn =
        mutableEnv.LANGFUSE_MIGRATION_V4_ALLOW_PREVIEW_OPT_IN;
      mutableEnv.LANGFUSE_MIGRATION_V4_ALLOW_PREVIEW_OPT_IN = "true";

      const setup = await createMcpTestSetup();
      const { projectId, orgId } = setup;
      const provider = `mcp-openai-${nanoid()}`;
      const llmApiKey = await prisma.llmApiKeys.create({
        data: {
          projectId,
          provider,
          adapter: LLMAdapter.OpenAI,
          secretKey: encrypt("test-secret"),
          displaySecretKey: "...cret",
          baseURL: llmServerUrl,
          customModels: [],
          withDefaultModels: true,
          extraHeaderKeys: [],
        },
      });
      const existing = await prisma.defaultLlmModel.create({
        data: {
          projectId,
          llmApiKeyId: llmApiKey.id,
          provider,
          adapter: LLMAdapter.OpenAI,
          model: "gpt-4o-mini",
        },
      });

      // VIEWER holds evalDefaultModel:read but not evalDefaultModel:CUD.
      const keyCreator = await prisma.user.create({
        data: { email: `mcp-default-model-viewer-${nanoid()}@example.com` },
      });
      const viewerKey = await createApiKey(prisma, {
        tenant: OrganizationId(orgId),
        scope: ProjectId(projectId),
        role: SystemRoleId("VIEWER"),
        createdBy: UserId(keyCreator.id),
      });
      const authenticated = await authenticator.authenticate({
        headers: {
          authorization: createBasicAuthHeader(
            viewerKey.publicKey,
            viewerKey.secretKey,
          ),
        },
      });
      if (!authenticated.success) throw authenticated.error;
      const { id: viewerKeyId } = await prisma.apiKey.findUniqueOrThrow({
        where: { publicKey: viewerKey.publicKey },
        select: { id: true },
      });

      const server = await createMcpServer({
        ...setup.context,
        apiKeyId: viewerKeyId,
        publicKey: viewerKey.publicKey,
        auth: authenticated.context,
      });
      const client = new Client({
        name: "default-model-scope-test",
        version: "1.0.0",
      });
      const [serverTransport, clientTransport] =
        InMemoryTransport.createLinkedPair();
      await server.connect(serverTransport);
      await client.connect(clientTransport);
      const requestsBefore = llmServerRequests;

      try {
        const read = await client.callTool({
          name: getDefaultEvaluationModelTool.name,
          arguments: {},
        });
        expect(read.isError).not.toBe(true);
        expect(JSON.stringify(read.content)).toContain(existing.id);

        const denied =
          'Access denied. The "evalDefaultModel:CUD" permission is required to access this resource.';
        await expect(
          client.callTool({
            name: setDefaultEvaluationModelTool.name,
            arguments: { provider, model: "gpt-4.1-mini" },
          }),
        ).rejects.toThrow(denied);
        await expect(
          client.callTool({
            name: deleteDefaultEvaluationModelTool.name,
            arguments: {},
          }),
        ).rejects.toThrow(denied);
      } finally {
        await client.close();
        mutableEnv.LANGFUSE_MIGRATION_V4_ALLOW_PREVIEW_OPT_IN =
          originalPreviewOptIn;
      }

      expect(llmServerRequests).toBe(requestsBefore);
      await expect(
        prisma.defaultLlmModel.findUniqueOrThrow({ where: { projectId } }),
      ).resolves.toMatchObject({ id: existing.id, model: "gpt-4o-mini" });
      await expect(
        prisma.auditLog.count({
          where: { projectId, resourceType: "defaultLlmModel" },
        }),
      ).resolves.toBe(0);
    });
  });

  describe("createAnnotationQueue tool", () => {
    it("should create a basic annotation queue", async () => {
      const { context, projectId } = await createMcpTestSetup();
      const scoreConfig = await createScoreConfig(projectId);
      const queueName = `mcp-queue-${nanoid()}`;

      const result = (await handleCreateAnnotationQueue(
        {
          name: queueName,
          description: "MCP queue",
          scoreConfigIds: [scoreConfig.id],
        },
        context,
      )) as {
        id: string;
        name: string;
        description: string;
        scoreConfigIds: string[];
      };

      expect(result.id).toBeDefined();
      expect(result.name).toBe(queueName);
      expect(result.description).toBe("MCP queue");
      expect(result.scoreConfigIds).toEqual([scoreConfig.id]);

      await expect(
        prisma.annotationQueue.findUniqueOrThrow({
          where: { id: result.id, projectId },
        }),
      ).resolves.toMatchObject({
        name: queueName,
        scoreConfigIds: [scoreConfig.id],
      });
    });
  });

  describe("createDashboardWidget tool", () => {
    it("should create a dashboard widget and audit the write", async () => {
      const setup = await createMcpTestSetup();
      const { projectId, apiKeyId } = setup;

      const result = (await handleCreateDashboardWidget(
        {
          definition: mcpWidgetDefinition(`mcp-widget-${nanoid()}`),
        },
        setup.context,
      )) as { id: string; name: string; url: string };

      expect(result).toMatchObject({
        id: expect.any(String),
        name: expect.stringContaining("mcp-widget-"),
        url: expect.stringContaining(`/project/${projectId}/widgets/`),
      });

      await expect(
        prisma.dashboardWidget.findFirst({
          where: { id: result.id, projectId },
        }),
      ).resolves.toMatchObject({
        id: result.id,
        projectId,
        view: "OBSERVATIONS",
      });

      await expect(
        verifyAuditLog({
          projectId,
          apiKeyId,
          resourceType: "dashboardWidget",
          resourceId: result.id,
          action: "create",
        }),
      ).resolves.toMatchObject({ resourceId: result.id, action: "create" });
    });

    it("rejects unsupported query filters before creating or updating a widget", async () => {
      const setup = await createMcpTestSetup();
      const definition = mcpWidgetDefinition("Filtered observations");
      const created = (await handleCreateDashboardWidget(
        { definition },
        setup.context,
      )) as { id: string; revision: number };
      definition.config.queries[0].filters = [
        { column: "notAViewFilter", type: "string", operator: "=", value: "x" },
      ];
      await expect(
        handleCreateDashboardWidget({ definition }, setup.context),
      ).rejects.toThrow(/Unsupported filter.*notAViewFilter/i);
      await expect(
        handleUpdateDashboardWidget(
          {
            widgetId: created.id,
            expectedRevision: created.revision,
            definition,
          },
          setup.context,
        ),
      ).rejects.toThrow(/Unsupported filter.*notAViewFilter/i);
      expect(
        await prisma.dashboardWidget.count({
          where: { projectId: setup.projectId },
        }),
      ).toBe(1);
      await expect(
        prisma.dashboardWidget.findUnique({ where: { id: created.id } }),
      ).resolves.toMatchObject({
        revision: created.revision,
        definition: { config: { queries: [{ filters: [] }] } },
      });
    });

    it("keeps observation and trace filter labels distinct on new writes", async () => {
      const setup = await createMcpTestSetup();
      const definition = mcpWidgetDefinition("Version-specific observations");
      definition.config.queries[0].filters = [
        {
          column: "Release",
          type: "string",
          operator: "=",
          value: "observation-release",
        },
        {
          column: "Version",
          type: "string",
          operator: "=",
          value: "observation-version",
        },
        {
          column: "Trace Release",
          type: "string",
          operator: "=",
          value: "trace-release",
        },
        {
          column: "Trace Version",
          type: "string",
          operator: "=",
          value: "trace-version",
        },
      ];
      const result = await handleCreateDashboardWidget(
        { definition },
        setup.context,
      );
      expect(result).toMatchObject({
        definition: {
          config: {
            queries: [
              {
                filters: [
                  { column: "release", value: "observation-release" },
                  { column: "version", value: "observation-version" },
                  { column: "traceRelease", value: "trace-release" },
                  { column: "traceVersion", value: "trace-version" },
                ],
              },
            ],
          },
        },
      });
    });

    it("preserves score-summary views while normalizing their supported filters", async () => {
      const setup = await createMcpTestSetup();
      const definition = mcpWidgetDefinition("Score records");
      definition.config.queries[0].view = "scores";
      definition.config.queries[0].filters = [
        {
          column: "Score Name",
          type: "string",
          operator: "=",
          value: "quality",
        },
      ];
      const result = await handleCreateDashboardWidget(
        { definition },
        setup.context,
      );
      expect(result).toMatchObject({
        definition: {
          config: {
            queries: [
              {
                view: "scores",
                filters: [
                  {
                    column: "name",
                    type: "string",
                    operator: "=",
                    value: "quality",
                  },
                ],
              },
            ],
          },
        },
      });
    });

    it("rejects an unknown widget breakdown field", async () => {
      const { context } = await createMcpTestSetup();
      const definition = mcpWidgetDefinition(`mcp-widget-${nanoid()}`);
      definition.config.queries[0].dimensions = [
        { field: "notAViewDimension" },
      ];
      definition.config.display.chartType = "BAR_TIME_SERIES";

      await expect(
        handleCreateDashboardWidget({ definition }, context),
      ).rejects.toThrow(/Unknown breakdown field: notAViewDimension/i);
    });
  });

  describe("dashboard CRUD tools", () => {
    const createWidgetForTest = async (
      setup: Awaited<ReturnType<typeof createMcpTestSetup>>,
    ) =>
      (await handleCreateDashboardWidget(
        {
          definition: mcpWidgetDefinition(`mcp-widget-${nanoid()}`),
        },
        setup.context,
      )) as { id: string; revision: number };
    const dashboardToolNames = (action: "dashboards:read" | "dashboards:CUD") =>
      [
        ...dashboardWidgetsFeature.tools,
        ...dashboardWidgetAuthoringFeature.tools,
      ]
        .filter(({ definition }) => definition.action === action)
        .map(({ definition }) => definition.name)
        .sort();
    const deniedWithout = (action: "dashboards:read" | "dashboards:CUD") =>
      `Access denied. The "${action}" permission is required to access this resource.`;
    const connectKeyWithRole = async (
      setup: Awaited<ReturnType<typeof createMcpTestSetup>>,
      role: "VIEWER" | "INGEST",
    ) => {
      const keyCreator = await prisma.user.create({
        data: { email: `mcp-dashboards-${role}-${nanoid()}@example.com` },
      });
      const key = await createApiKey(prisma, {
        tenant: OrganizationId(setup.orgId),
        scope: ProjectId(setup.projectId),
        role: SystemRoleId(role),
        createdBy: UserId(keyCreator.id),
      });
      const authenticated = await authenticator.authenticate({
        headers: {
          authorization: createBasicAuthHeader(key.publicKey, key.secretKey),
        },
      });
      if (!authenticated.success) throw authenticated.error;
      const { id: apiKeyId } = await prisma.apiKey.findUniqueOrThrow({
        where: { publicKey: key.publicKey },
        select: { id: true },
      });
      const server = await createMcpServer({
        ...setup.context,
        apiKeyId,
        publicKey: key.publicKey,
        auth: authenticated.context,
      });
      const client = new Client({
        name: `dashboard-${role}-scope-test`,
        version: "1.0.0",
      });
      const [serverTransport, clientTransport] =
        InMemoryTransport.createLinkedPair();
      await server.connect(serverTransport);
      await client.connect(clientTransport);
      return client;
    };

    it("denies dashboard and widget reads to a key without dashboards:read", async () => {
      const setup = await createMcpTestSetup();
      const created = await createWidgetForTest(setup);
      const dashboard = (await handleCreateDashboard(
        { name: `mcp-dashboard-${nanoid()}`, description: "" },
        setup.context,
      )) as { id: string };
      const resource = new RegExp(`${dashboard.id}|${created.id}`);
      const reads = {
        listDashboards: [{ page: 1, limit: 50 }, resource],
        getDashboard: [{ dashboardId: dashboard.id }, resource],
        listDashboardWidgets: [{ page: 1, limit: 50 }, resource],
        getDashboardWidget: [{ widgetId: created.id }, resource],
        getDashboardWidgetGuide: [{}, /schemaVersion/],
      } as const;
      // A new dashboard read tool must join the table.
      expect(Object.keys(reads).sort()).toEqual(
        dashboardToolNames("dashboards:read"),
      );

      // VIEWER holds dashboards:read; INGEST holds no dashboard permission.
      const viewer = await connectKeyWithRole(setup, "VIEWER");
      const ingest = await connectKeyWithRole(setup, "INGEST");
      try {
        for (const [name, [args, shows]] of Object.entries(reads)) {
          const allowed = await viewer.callTool({ name, arguments: args });
          expect(allowed.isError, name).not.toBe(true);
          expect(JSON.stringify(allowed.content), name).toMatch(shows);

          await expect(
            ingest.callTool({ name, arguments: args }),
            name,
          ).rejects.toThrow(deniedWithout("dashboards:read"));
        }
      } finally {
        await viewer.close();
        await ingest.close();
      }
    });

    it("denies dashboard, widget, and placement writes to a key without dashboards:CUD", async () => {
      const setup = await createMcpTestSetup();
      const { projectId } = setup;
      const created = await createWidgetForTest(setup);
      const dashboard = (await handleCreateDashboard(
        { name: `mcp-dashboard-${nanoid()}`, description: "" },
        setup.context,
      )) as { id: string };
      const placement = (await handleAddDashboardPlacement(
        { dashboardId: dashboard.id, type: "widget", widgetId: created.id },
        setup.context,
      )) as { id: string };
      const writes = {
        createDashboardWidget: {
          definition: mcpWidgetDefinition("Denied widget"),
        },
        saveDashboardWidget: {
          definition: mcpWidgetDefinition("Denied saved widget"),
        },
        updateDashboardWidget: {
          widgetId: created.id,
          expectedRevision: created.revision,
          definition: mcpWidgetDefinition("Denied rename"),
        },
        deleteDashboardWidget: { widgetId: created.id },
        createDashboard: { name: "Denied dashboard", description: "" },
        updateDashboard: { dashboardId: dashboard.id, name: "Denied rename" },
        deleteDashboard: { dashboardId: dashboard.id },
        addDashboardPlacement: {
          dashboardId: dashboard.id,
          type: "preset",
          presetId: "home-score-analytics",
        },
        updateDashboardPlacement: {
          dashboardId: dashboard.id,
          placementId: placement.id,
          x: 3,
        },
        deleteDashboardPlacement: {
          dashboardId: dashboard.id,
          placementId: placement.id,
        },
        convertDashboardPlacement: {
          dashboardId: dashboard.id,
          queryVersion: "v2",
          expectedPlacement: {
            type: "preset",
            id: "denied-preset",
            presetId: "home-model-costs",
            x: 0,
            y: 0,
            x_size: 6,
            y_size: 4,
          },
        },
      };
      // A new dashboard write tool must join the table.
      expect(Object.keys(writes).sort()).toEqual(
        dashboardToolNames("dashboards:CUD"),
      );
      const snapshot = async () => ({
        dashboards: await prisma.dashboard.findMany({
          where: { projectId },
          select: { id: true, name: true, definition: true },
        }),
        widgets: await prisma.dashboardWidget.findMany({
          where: { projectId },
          select: { id: true, name: true },
        }),
        auditLogs: await prisma.auditLog.count({ where: { projectId } }),
      });
      const before = await snapshot();

      // VIEWER holds dashboards:read but not dashboards:CUD.
      const viewer = await connectKeyWithRole(setup, "VIEWER");
      try {
        for (const [name, args] of Object.entries(writes))
          await expect(
            viewer.callTool({ name, arguments: args }),
            name,
          ).rejects.toThrow(deniedWithout("dashboards:CUD"));
      } finally {
        await viewer.close();
      }

      expect(await snapshot()).toEqual(before);
    });

    it("runs the dashboard and placement write lifecycle", async () => {
      const setup = await createMcpTestSetup();
      const created = await createWidgetForTest(setup);
      const newName = `mcp-widget-renamed-${nanoid()}`;

      await expect(
        handleUpdateDashboardWidget(
          {
            widgetId: created.id,
            expectedRevision: created.revision,
            definition: mcpWidgetDefinition(newName),
          },
          setup.context,
        ),
      ).resolves.toMatchObject({ id: created.id, name: newName });

      const audit = await verifyAuditLog({
        projectId: setup.projectId,
        apiKeyId: setup.apiKeyId,
        resourceType: "dashboardWidget",
        resourceId: created.id,
        action: "update",
      });
      const before =
        typeof audit.before === "string"
          ? JSON.parse(audit.before)
          : audit.before;
      const after =
        typeof audit.after === "string" ? JSON.parse(audit.after) : audit.after;
      expect(before).toMatchObject({
        id: created.id,
        revision: created.revision,
      });
      expect(after).toMatchObject({
        id: created.id,
        name: newName,
        revision: created.revision + 1,
      });
      expect(before.name).not.toBe(newName);

      const dashboard = (await handleCreateDashboard(
        {
          name: `mcp-dashboard-${nanoid()}`,
          description: "",
          definition: { widgets: [] },
        },
        setup.context,
      )) as { id: string };

      const edit = {
        dashboardId: dashboard.id,
        name: "MCP dashboard updated",
        definition: { widgets: [] },
        defaultDateRange: "90d",
      };
      for (const [tool, input] of [
        [createDashboardTool, { name: edit.name, definition: edit.definition }],
        [updateDashboardTool, edit],
      ] as const) {
        const schema: ReturnType<typeof z.toJSONSchema> = JSON.parse(
          JSON.stringify(tool.inputSchema),
        );
        const fields = z.fromJSONSchema(schema);
        expect(fields.safeParse(input).success).toBe(true);
        expect(
          fields.safeParse({
            ...input,
            definition: { widgets: [], blocks: [] },
          }).success,
        ).toBe(false);
      }
      await expect(
        handleUpdateDashboard(edit, setup.context),
      ).resolves.toMatchObject({
        id: dashboard.id,
        name: "MCP dashboard updated",
        definition: { widgets: [] },
        defaultDateRange: "90d",
      });

      const added = (await handleAddDashboardPlacement(
        { dashboardId: dashboard.id, type: "widget", widgetId: created.id },
        setup.context,
      )) as { id: string } & Record<string, unknown>;

      expect(added).toEqual({
        type: "widget",
        id: expect.any(String),
        widgetId: created.id,
        x: 0,
        y: 0,
        width: 6,
        height: 6,
      });

      const snapshot = (await handleGetDashboard(
        { dashboardId: dashboard.id },
        setup.context,
      )) as { definition: unknown };
      const definition = DashboardSchema.shape.definition.parse(
        snapshot.definition,
      );
      const resized = { ...definition.widgets[0], height: 3 };
      await expect(
        handleUpdateDashboard(
          {
            dashboardId: dashboard.id,
            definition: { ...definition, widgets: [resized] },
          },
          setup.context,
        ),
      ).resolves.toMatchObject({
        definition: { widgets: [resized] },
      });

      await expect(
        handleUpdateDashboardPlacement(
          {
            dashboardId: dashboard.id,
            placementId: added.id,
            x: 4,
            width: 4,
          },
          setup.context,
        ),
      ).resolves.toMatchObject({ id: added.id, x: 4, width: 4 });
      await expect(
        handleDeleteDashboardPlacement(
          { dashboardId: dashboard.id, placementId: added.id },
          setup.context,
        ),
      ).resolves.toEqual({ message: "Placement successfully deleted" });
      await expect(
        handleDeleteDashboardWidget({ widgetId: created.id }, setup.context),
      ).resolves.toEqual({
        message: "Dashboard widget successfully deleted",
      });
      await expect(
        handleDeleteDashboard({ dashboardId: dashboard.id }, setup.context),
      ).resolves.toEqual({ message: "Dashboard successfully deleted" });
      await expect(
        prisma.dashboardWidget.findUnique({ where: { id: created.id } }),
      ).resolves.toBeNull();
      await expect(
        prisma.dashboard.findUnique({ where: { id: dashboard.id } }),
      ).resolves.toBeNull();
    });

    it("uses context.projectId for dashboard write isolation", async () => {
      const owner = await createMcpTestSetup();
      const other = await createMcpTestSetup();
      const created = await createWidgetForTest(owner);
      const dashboard = (await handleCreateDashboard(
        { name: `private-mcp-dashboard-${nanoid()}`, description: "" },
        owner.context,
      )) as { id: string };
      const placement = (await handleAddDashboardPlacement(
        { dashboardId: dashboard.id, type: "widget", widgetId: created.id },
        owner.context,
      )) as { id: string };

      await expect(
        handleUpdateDashboard(
          { dashboardId: dashboard.id, name: "Cross-project rename" },
          other.context,
        ),
      ).rejects.toThrow(/not found/i);
      await expect(
        handleUpdateDashboardWidget(
          {
            widgetId: created.id,
            expectedRevision: created.revision,
            definition: mcpWidgetDefinition("Cross-project widget rename"),
          },
          other.context,
        ),
      ).rejects.toThrow(/not found/i);
      await expect(
        handleUpdateDashboardPlacement(
          {
            dashboardId: dashboard.id,
            placementId: placement.id,
            x: 4,
          },
          other.context,
        ),
      ).rejects.toThrow(/not found/i);

      await expect(
        handleGetDashboard({ dashboardId: dashboard.id }, owner.context),
      ).resolves.toMatchObject({
        name: expect.stringContaining("private-mcp-dashboard-"),
        definition: {
          widgets: [expect.objectContaining({ id: placement.id, x: 0 })],
        },
      });
      await expect(
        handleGetDashboardWidget({ widgetId: created.id }, owner.context),
      ).resolves.toMatchObject({
        id: created.id,
        name: expect.stringContaining("mcp-widget-"),
      });
    });

    it("rejects widget placements without a widgetId", async () => {
      const setup = await createMcpTestSetup();
      const dashboard = (await handleCreateDashboard(
        { name: `mcp-dashboard-${nanoid()}`, description: "" },
        setup.context,
      )) as { id: string };

      await expect(
        handleAddDashboardPlacement(
          { dashboardId: dashboard.id, type: "widget", id: "placement-1" },
          setup.context,
        ),
      ).rejects.toThrow(/widgetId is required/);
    });

    it("rejects dashboard updates without any patch field", async () => {
      const setup = await createMcpTestSetup();
      const dashboard = (await handleCreateDashboard(
        { name: `mcp-dashboard-${nanoid()}`, description: "" },
        setup.context,
      )) as { id: string };

      await expect(
        handleUpdateDashboard({ dashboardId: dashboard.id }, setup.context),
      ).rejects.toThrow(/at least one field/i);
    });
  });

  describe("createTextPrompt tool", () => {
    it("counts the latest label toward the label limit", async () => {
      const { context, projectId } = await createMcpTestSetup();
      const promptName = `create-label-limit-${nanoid()}`;

      await expect(
        handleCreateTextPrompt(
          {
            name: promptName,
            prompt: "Test",
            labels: Array.from(
              { length: PROMPT_LABELS_MAX_COUNT },
              (_, i) => `label-${i}`,
            ),
          },
          context,
        ),
      ).rejects.toThrow(/at most/);

      expect(
        await prisma.prompt.count({ where: { projectId, name: promptName } }),
      ).toBe(0);
    });

    it("should create a simple text prompt", async () => {
      const { context } = await createMcpTestSetup();
      const promptName = `text-prompt-${nanoid()}`;

      const result = (await handleCreateTextPrompt(
        {
          name: promptName,
          prompt: "You are a helpful assistant.",
        },
        context,
      )) as {
        id: string;
        name: string;
        version: number;
        type: string;
        labels: string[];
        message: string;
      };

      expect(result.id).toBeDefined();
      expect(result.name).toBe(promptName);
      expect(result.version).toBe(1);
      expect(result.type).toBe("text");
      // First version automatically gets 'latest' label
      expect(result.labels).toContain("latest");
      expect(result.message).toContain("Successfully created");
    });

    it("should create text prompt with non-production labels", async () => {
      const { context } = await createMcpTestSetup();
      const promptName = `text-prompt-${nanoid()}`;

      const result = (await handleCreateTextPrompt(
        {
          name: promptName,
          prompt: "Staged prompt",
          labels: ["staged", "stable"],
        },
        context,
      )) as {
        labels: string[];
        message: string;
      };

      expect(result.labels).toEqual(
        expect.arrayContaining(["staged", "stable"]),
      );
      expect(result.message).toContain("staged");
    });

    it("should reject text prompt creation with the production label", async () => {
      const { context } = await createMcpTestSetup();
      const promptName = `text-prompt-${nanoid()}`;

      await expect(
        handleCreateTextPrompt(
          {
            name: promptName,
            prompt: "Production prompt",
            labels: ["production"],
          },
          context,
        ),
      ).rejects.toThrow(/production.*cannot be assigned/i);
    });

    it("should create text prompt with config", async () => {
      const { context } = await createMcpTestSetup();
      const promptName = `text-prompt-${nanoid()}`;

      const result = (await handleCreateTextPrompt(
        {
          name: promptName,
          prompt: "Test with config",
          config: { model: "gpt-4", temperature: 0.7 },
        },
        context,
      )) as {
        config: Record<string, unknown>;
      };

      expect(result.config).toEqual({ model: "gpt-4", temperature: 0.7 });
    });

    it("should create text prompt with tags", async () => {
      const { context } = await createMcpTestSetup();
      const promptName = `text-prompt-${nanoid()}`;

      const result = (await handleCreateTextPrompt(
        {
          name: promptName,
          prompt: "Test with tags",
          tags: ["experimental", "v2"],
        },
        context,
      )) as {
        tags: string[];
      };

      expect(result.tags).toEqual(["experimental", "v2"]);
    });

    it("should create text prompt with commit message", async () => {
      const { context } = await createMcpTestSetup();
      const promptName = `text-prompt-${nanoid()}`;

      const result = (await handleCreateTextPrompt(
        {
          name: promptName,
          prompt: "Test with commit message",
          commitMessage: "Initial production version",
        },
        context,
      )) as {
        id: string;
      };

      // Verify the commit message is stored
      const prompt = await prisma.prompt.findUnique({
        where: { id: result.id },
      });
      expect(prompt?.commitMessage).toBe("Initial production version");
    });

    it("should auto-increment version for same prompt name", async () => {
      const { context } = await createMcpTestSetup();
      const promptName = `text-prompt-${nanoid()}`;

      // Create first version
      const result1 = (await handleCreateTextPrompt(
        {
          name: promptName,
          prompt: "Version 1",
        },
        context,
      )) as { version: number };

      // Create second version
      const result2 = (await handleCreateTextPrompt(
        {
          name: promptName,
          prompt: "Version 2",
        },
        context,
      )) as { version: number };

      expect(result1.version).toBe(1);
      expect(result2.version).toBe(2);
    });

    it("should create audit log entry", async () => {
      const { context, projectId, apiKeyId } = await createMcpTestSetup();
      const promptName = `text-prompt-${nanoid()}`;

      const result = (await handleCreateTextPrompt(
        {
          name: promptName,
          prompt: "Audited prompt",
        },
        context,
      )) as { id: string };

      const auditLogEntry = await verifyAuditLog({
        projectId,
        resourceType: "prompt",
        resourceId: result.id,
        action: "create",
        apiKeyId,
      });

      expect(auditLogEntry.after).toBeDefined();
      expect(auditLogEntry.before).toBeNull();
    });

    it("should use context.projectId for tenant isolation", async () => {
      const { context: context1, projectId: projectId1 } =
        await createMcpTestSetup();

      const promptName = `isolated-${nanoid()}`;

      // Create prompt in project 1
      const result1 = (await handleCreateTextPrompt(
        {
          name: promptName,
          prompt: "Project 1 prompt",
        },
        context1,
      )) as { id: string };

      // Verify it's in project 1
      const prompt = await prisma.prompt.findUnique({
        where: { id: result1.id },
      });
      expect(prompt?.projectId).toBe(projectId1);
    });

    it("should support template variables in prompt", async () => {
      const { context } = await createMcpTestSetup();
      const promptName = `text-prompt-${nanoid()}`;

      const result = (await handleCreateTextPrompt(
        {
          name: promptName,
          prompt: "Hello {{name}}, welcome to {{service}}!",
        },
        context,
      )) as { id: string };

      const prompt = await prisma.prompt.findUnique({
        where: { id: result.id },
      });
      expect(prompt?.prompt).toBe("Hello {{name}}, welcome to {{service}}!");
    });

    it("should ignore 'latest' in user-provided labels (auto-managed)", async () => {
      const { context } = await createMcpTestSetup();
      const promptName = `text-prompt-${nanoid()}`;

      // 'latest' is auto-managed, so if user provides it, it's ignored
      // but the system will still add 'latest' automatically
      const result = (await handleCreateTextPrompt(
        {
          name: promptName,
          prompt: "Test",
          labels: ["latest", "stable"],
        },
        context,
      )) as { labels: string[] };

      // Should have 'latest' (auto) and 'stable' (user-provided)
      expect(result.labels).toContain("latest");
      expect(result.labels).toContain("stable");
    });

    it("should set createdBy to API", async () => {
      const { context } = await createMcpTestSetup();
      const promptName = `text-prompt-${nanoid()}`;

      const result = (await handleCreateTextPrompt(
        {
          name: promptName,
          prompt: "Test",
        },
        context,
      )) as { createdBy: string };

      expect(result.createdBy).toBe("API");
    });
  });

  describe("createChatPrompt tool", () => {
    it("should create a simple chat prompt", async () => {
      const { context } = await createMcpTestSetup();
      const promptName = `chat-prompt-${nanoid()}`;

      const result = (await handleCreateChatPrompt(
        {
          name: promptName,
          prompt: [
            { role: "system", content: "You are a helpful assistant." },
            { role: "user", content: "Help me with {{task}}" },
          ],
        },
        context,
      )) as {
        id: string;
        name: string;
        version: number;
        type: string;
        labels: string[];
        message: string;
      };

      expect(result.id).toBeDefined();
      expect(result.name).toBe(promptName);
      expect(result.version).toBe(1);
      expect(result.type).toBe("chat");
      // First version automatically gets 'latest' label
      expect(result.labels).toContain("latest");
      expect(result.message).toContain("Successfully created");
    });

    it("should create chat prompt with non-production labels", async () => {
      const { context } = await createMcpTestSetup();
      const promptName = `chat-prompt-${nanoid()}`;

      const result = (await handleCreateChatPrompt(
        {
          name: promptName,
          prompt: [{ role: "system", content: "System instruction" }],
          labels: ["staged"],
        },
        context,
      )) as {
        labels: string[];
      };

      expect(result.labels).toContain("staged");
    });

    it("should reject chat prompt creation with the production label", async () => {
      const { context } = await createMcpTestSetup();
      const promptName = `chat-prompt-${nanoid()}`;

      await expect(
        handleCreateChatPrompt(
          {
            name: promptName,
            prompt: [{ role: "system", content: "System instruction" }],
            labels: ["production"],
          },
          context,
        ),
      ).rejects.toThrow(/production.*cannot be assigned/i);
    });

    it("should create chat prompt with multiple message roles", async () => {
      const { context } = await createMcpTestSetup();
      const promptName = `chat-prompt-${nanoid()}`;

      const messages = [
        { role: "system", content: "You are an expert." },
        { role: "user", content: "What is {{topic}}?" },
        { role: "assistant", content: "I will explain {{topic}}." },
      ];

      const result = (await handleCreateChatPrompt(
        {
          name: promptName,
          prompt: messages,
        },
        context,
      )) as { id: string };

      const prompt = await prisma.prompt.findUnique({
        where: { id: result.id },
      });

      expect(prompt?.prompt).toEqual(messages);
    });

    it("should create chat prompt with config", async () => {
      const { context } = await createMcpTestSetup();
      const promptName = `chat-prompt-${nanoid()}`;

      const result = (await handleCreateChatPrompt(
        {
          name: promptName,
          prompt: [{ role: "system", content: "Test" }],
          config: { model: "gpt-4-turbo", maxTokens: 1000 },
        },
        context,
      )) as {
        config: Record<string, unknown>;
      };

      expect(result.config).toEqual({ model: "gpt-4-turbo", maxTokens: 1000 });
    });

    it("should create chat prompt with tags", async () => {
      const { context } = await createMcpTestSetup();
      const promptName = `chat-prompt-${nanoid()}`;

      const result = (await handleCreateChatPrompt(
        {
          name: promptName,
          prompt: [{ role: "system", content: "Test" }],
          tags: ["multi-turn", "conversational"],
        },
        context,
      )) as {
        tags: string[];
      };

      expect(result.tags).toEqual(["multi-turn", "conversational"]);
    });

    it("should auto-increment version for same prompt name", async () => {
      const { context } = await createMcpTestSetup();
      const promptName = `chat-prompt-${nanoid()}`;

      const result1 = (await handleCreateChatPrompt(
        {
          name: promptName,
          prompt: [{ role: "system", content: "V1" }],
        },
        context,
      )) as { version: number };

      const result2 = (await handleCreateChatPrompt(
        {
          name: promptName,
          prompt: [{ role: "system", content: "V2" }],
        },
        context,
      )) as { version: number };

      expect(result1.version).toBe(1);
      expect(result2.version).toBe(2);
    });

    it("should create audit log entry", async () => {
      const { context, projectId, apiKeyId } = await createMcpTestSetup();
      const promptName = `chat-prompt-${nanoid()}`;

      const result = (await handleCreateChatPrompt(
        {
          name: promptName,
          prompt: [{ role: "system", content: "Audited" }],
        },
        context,
      )) as { id: string };

      const auditLogEntry = await verifyAuditLog({
        projectId,
        resourceType: "prompt",
        resourceId: result.id,
        action: "create",
        apiKeyId,
      });

      expect(auditLogEntry.after).toBeDefined();
      expect(auditLogEntry.before).toBeNull();
    });

    it("should use context.projectId for tenant isolation", async () => {
      const { context: context1, projectId: projectId1 } =
        await createMcpTestSetup();

      const promptName = `isolated-chat-${nanoid()}`;

      const result = (await handleCreateChatPrompt(
        {
          name: promptName,
          prompt: [{ role: "system", content: "Project 1" }],
        },
        context1,
      )) as { id: string };

      const prompt = await prisma.prompt.findUnique({
        where: { id: result.id },
      });
      expect(prompt?.projectId).toBe(projectId1);
    });

    it("should support template variables in messages", async () => {
      const { context } = await createMcpTestSetup();
      const promptName = `chat-prompt-${nanoid()}`;

      const result = (await handleCreateChatPrompt(
        {
          name: promptName,
          prompt: [
            { role: "system", content: "You are a {{domain}} expert." },
            { role: "user", content: "Explain {{concept}} to me." },
          ],
        },
        context,
      )) as { id: string };

      const prompt = await prisma.prompt.findUnique({
        where: { id: result.id },
      });

      const messages = prompt?.prompt as Array<{
        role: string;
        content: string;
      }>;
      expect(messages[0].content).toContain("{{domain}}");
      expect(messages[1].content).toContain("{{concept}}");
    });

    it("should reject empty message array", async () => {
      const { context } = await createMcpTestSetup();
      const promptName = `chat-prompt-${nanoid()}`;

      // Empty array is now rejected - chat prompts need at least one message
      await expect(
        handleCreateChatPrompt(
          {
            name: promptName,
            prompt: [],
          },
          context,
        ),
      ).rejects.toMatchObject({
        issues: expect.arrayContaining([
          expect.objectContaining({
            path: ["prompt"],
            code: "too_small",
            message: "Chat prompts must have at least one message",
          }),
        ]),
      });
    });

    it("should set createdBy to API", async () => {
      const { context } = await createMcpTestSetup();
      const promptName = `chat-prompt-${nanoid()}`;

      const result = (await handleCreateChatPrompt(
        {
          name: promptName,
          prompt: [{ role: "system", content: "Test" }],
        },
        context,
      )) as { createdBy: string };

      expect(result.createdBy).toBe("API");
    });
  });

  describe("updatePromptLabels tool", () => {
    it("should update labels for a prompt version", async () => {
      const { context, projectId } = await createMcpTestSetup();
      const promptName = `update-labels-${nanoid()}`;

      await createPromptInDb({
        name: promptName,
        prompt: "Test",
        projectId,
        labels: [],
        version: 1,
      });

      const result = (await handleUpdatePromptLabels(
        {
          name: promptName,
          version: 1,
          newLabels: ["production"],
        },
        context,
      )) as {
        id: string;
        name: string;
        version: number;
        labels: string[];
        message: string;
      };

      expect(result.name).toBe(promptName);
      expect(result.version).toBe(1);
      expect(result.labels).toContain("production");
      expect(result.message).toContain("Successfully updated");
    });

    it("should remove labels from other versions (label uniqueness)", async () => {
      const { context, projectId } = await createMcpTestSetup();
      const promptName = `label-unique-${nanoid()}`;

      // Create v1 with production label
      await createPromptInDb({
        name: promptName,
        prompt: "V1",
        projectId,
        labels: ["production"],
        version: 1,
      });

      // Create v2 without labels
      await createPromptInDb({
        name: promptName,
        prompt: "V2",
        projectId,
        labels: [],
        version: 2,
      });

      // Move production to v2
      await handleUpdatePromptLabels(
        {
          name: promptName,
          version: 2,
          newLabels: ["production"],
        },
        context,
      );

      // Verify v1 no longer has production
      const v1 = await prisma.prompt.findFirst({
        where: { projectId, name: promptName, version: 1 },
      });
      expect(v1?.labels).not.toContain("production");

      // Verify v2 now has production
      const v2 = await prisma.prompt.findFirst({
        where: { projectId, name: promptName, version: 2 },
      });
      expect(v2?.labels).toContain("production");
    });

    it("should allow setting multiple labels", async () => {
      const { context, projectId } = await createMcpTestSetup();
      const promptName = `multi-labels-${nanoid()}`;

      await createPromptInDb({
        name: promptName,
        prompt: "Test",
        projectId,
        labels: [],
        version: 1,
      });

      const result = (await handleUpdatePromptLabels(
        {
          name: promptName,
          version: 1,
          newLabels: ["staging", "testing", "qa"],
        },
        context,
      )) as {
        labels: string[];
      };

      expect(result.labels).toEqual(
        expect.arrayContaining(["staging", "testing", "qa"]),
      );
    });

    it("should add new labels to existing labels (additive behavior)", async () => {
      const { context } = await createMcpTestSetup();
      const promptName = `add-labels-${nanoid()}`;

      // Create via handler so it gets 'latest' automatically
      const created = (await handleCreateTextPrompt(
        {
          name: promptName,
          prompt: "Test",
          labels: ["stable"],
        },
        context,
      )) as { version: number; labels: string[] };

      expect(created.labels).toContain("stable");
      expect(created.labels).toContain("latest");

      // The updatePromptLabels action ADDS labels, not replaces them
      const result = (await handleUpdatePromptLabels(
        {
          name: promptName,
          version: created.version,
          newLabels: ["staging"],
        },
        context,
      )) as {
        labels: string[];
        message: string;
      };

      // Should have all labels: original + new
      expect(result.labels).toContain("latest");
      expect(result.labels).toContain("stable");
      expect(result.labels).toContain("staging");
    });

    it("rejects additions that push a version past the label limit", async () => {
      const { context, projectId } = await createMcpTestSetup();
      const promptName = `label-limit-${nanoid()}`;
      const existingLabels = Array.from(
        { length: PROMPT_LABELS_MAX_COUNT },
        (_, i) => `label-${i}`,
      );

      const prompt = await createPromptInDb({
        name: promptName,
        prompt: "Test",
        projectId,
        labels: existingLabels,
        version: 1,
      });

      await expect(
        handleUpdatePromptLabels(
          { name: promptName, version: 1, newLabels: ["one-too-many"] },
          context,
        ),
      ).rejects.toThrow(/at most/);

      const stored = await prisma.prompt.findUniqueOrThrow({
        where: { id: prompt.id },
      });
      expect(stored.labels).toHaveLength(PROMPT_LABELS_MAX_COUNT);
    });

    it("lets a version stored above the label limit shrink", async () => {
      const { context, projectId } = await createMcpTestSetup();
      const promptName = `label-shrink-${nanoid()}`;
      const existingLabels = Array.from(
        { length: PROMPT_LABELS_MAX_COUNT + 5 },
        (_, i) => `label-${i}`,
      );

      const prompt = await createPromptInDb({
        name: promptName,
        prompt: "Test",
        projectId,
        labels: existingLabels,
        version: 1,
      });

      await handleUpdatePromptLabels(
        { name: promptName, version: 1, removeLabels: ["label-0"] },
        context,
      );

      const stored = await prisma.prompt.findUniqueOrThrow({
        where: { id: prompt.id },
      });
      expect(stored.labels).toHaveLength(PROMPT_LABELS_MAX_COUNT + 4);
    });

    it("should throw error for non-existent prompt", async () => {
      const { context } = await createMcpTestSetup();

      await expect(
        handleUpdatePromptLabels(
          {
            name: "non-existent",
            version: 1,
            newLabels: ["production"],
          },
          context,
        ),
      ).rejects.toThrow(/not found/i);
    });

    it("should throw error for non-existent version", async () => {
      const { context, projectId } = await createMcpTestSetup();
      const promptName = `version-check-${nanoid()}`;

      await createPromptInDb({
        name: promptName,
        prompt: "Test",
        projectId,
        version: 1,
      });

      await expect(
        handleUpdatePromptLabels(
          {
            name: promptName,
            version: 999,
            newLabels: ["production"],
          },
          context,
        ),
      ).rejects.toThrow(/not found/i);
    });

    it("should create audit log entry with before and after states", async () => {
      const { context, projectId, apiKeyId } = await createMcpTestSetup();
      const promptName = `audit-update-${nanoid()}`;

      // Create via handler to get proper structure
      const created = (await handleCreateTextPrompt(
        {
          name: promptName,
          prompt: "Test",
          labels: ["staging"],
        },
        context,
      )) as { version: number };

      const result = (await handleUpdatePromptLabels(
        {
          name: promptName,
          version: created.version,
          newLabels: ["qa"],
        },
        context,
      )) as { id: string };

      const auditLogEntry = await verifyAuditLog({
        projectId,
        resourceType: "prompt",
        resourceId: result.id,
        action: "update",
        apiKeyId,
      });

      expect(auditLogEntry.before).toBeDefined();
      expect(auditLogEntry.after).toBeDefined();

      // Audit log stores JSON strings - parse them
      const beforeState =
        typeof auditLogEntry.before === "string"
          ? (JSON.parse(auditLogEntry.before) as Record<string, unknown>)
          : (auditLogEntry.before as Record<string, unknown>);
      const afterState =
        typeof auditLogEntry.after === "string"
          ? (JSON.parse(auditLogEntry.after) as Record<string, unknown>)
          : (auditLogEntry.after as Record<string, unknown>);

      // Verify the before and after are different and contain labels
      expect(beforeState).toHaveProperty("labels");
      expect(afterState).toHaveProperty("labels");
      // Should have the new label added
      expect(afterState.labels).toContain("qa");
      // Should preserve original labels (additive behavior)
      expect(afterState.labels).toContain("staging");
    });

    it("should use context.projectId for tenant isolation", async () => {
      const { context: context1, projectId: projectId1 } =
        await createMcpTestSetup();
      const { context: context2 } = await createMcpTestSetup();

      const promptName = `isolated-update-${nanoid()}`;

      // Create prompt in project 1
      await createPromptInDb({
        name: promptName,
        prompt: "Project 1",
        projectId: projectId1,
        version: 1,
      });

      // Project 2 should not be able to update it
      await expect(
        handleUpdatePromptLabels(
          {
            name: promptName,
            version: 1,
            newLabels: ["production"],
          },
          context2,
        ),
      ).rejects.toThrow(/not found/i);

      // Project 1 should be able to update it
      const result = await handleUpdatePromptLabels(
        {
          name: promptName,
          version: 1,
          newLabels: ["production"],
        },
        context1,
      );

      expect(result).toBeDefined();
    });

    it("should reject 'latest' label", async () => {
      const { context, projectId } = await createMcpTestSetup();
      const promptName = `latest-reject-${nanoid()}`;

      await createPromptInDb({
        name: promptName,
        prompt: "Test",
        projectId,
        version: 1,
      });

      // 'latest' is auto-managed and cannot be set manually
      await expect(
        handleUpdatePromptLabels(
          {
            name: promptName,
            version: 1,
            newLabels: ["latest"],
          },
          context,
        ),
      ).rejects.toThrow();
    });

    it("should remove labels listed in removeLabels and keep the others", async () => {
      const { context, projectId } = await createMcpTestSetup();
      const promptName = `remove-labels-${nanoid()}`;

      await createPromptInDb({
        name: promptName,
        prompt: "Test",
        projectId,
        version: 1,
        labels: ["latest", "candidate", "staging"],
      });

      const result = (await handleUpdatePromptLabels(
        {
          name: promptName,
          version: 1,
          newLabels: ["production"],
          removeLabels: ["candidate"],
        },
        context,
      )) as { labels: string[] };

      expect(result.labels.sort()).toEqual(
        ["latest", "production", "staging"].sort(),
      );
    });

    it("should reject removing a label that another prompt depends on", async () => {
      const { context } = await createMcpTestSetup();
      const childName = `remove-labels-child-${nanoid()}`;
      const parentName = `remove-labels-parent-${nanoid()}`;

      const child = (await handleCreateTextPrompt(
        { name: childName, prompt: "Child", labels: ["candidate"] },
        context,
      )) as { version: number };

      await handleCreateTextPrompt(
        {
          name: parentName,
          prompt: `Parent: @@@langfusePrompt:name=${childName}|label=candidate@@@`,
        },
        context,
      );

      await expect(
        handleUpdatePromptLabels(
          {
            name: childName,
            version: child.version,
            removeLabels: ["candidate"],
          },
          context,
        ),
      ).rejects.toMatchObject({
        httpCode: 400,
        message: expect.stringMatching(/depending on the prompt label/),
      });
    });

    it("should handle special characters in prompt name", async () => {
      const { context, projectId } = await createMcpTestSetup();
      const promptName = `special!@#$-${nanoid()}`;

      await createPromptInDb({
        name: promptName,
        prompt: "Test",
        projectId,
        version: 1,
      });

      const result = (await handleUpdatePromptLabels(
        {
          name: promptName,
          version: 1,
          newLabels: ["production"],
        },
        context,
      )) as { name: string };

      expect(result.name).toBe(promptName);
    });
  });

  describe("external media storage tools", () => {
    it("configures, reads, and deletes project storage with audit logs", async () => {
      const setup = await createMcpTestSetup();

      await expect(
        externalMediaStorageFeature.isEnabled(setup.context),
      ).resolves.toBe(false);
      await prisma.organization.update({
        where: { id: setup.context.orgId },
        data: { cloudConfig: { plan: "Enterprise" } },
      });
      await expect(
        externalMediaStorageFeature.isEnabled(setup.context),
      ).resolves.toBe(true);

      await expect(
        handleConfigureExternalMediaStorage(
          {
            type: "S3",
            bucketName: "media-bucket",
            region: "us-east-1",
            accessKeyId: "test-access-key",
            secretAccessKey: "test-secret-key",
            prefix: "media/",
            forcePathStyle: false,
          },
          setup.context,
        ),
      ).resolves.toEqual({ success: true });

      await expect(
        handleGetExternalMediaStorage({}, setup.context),
      ).resolves.toMatchObject({
        bucketName: "media-bucket",
        prefix: "media/",
        secretAccessKeyDisplay: expect.not.stringContaining("test-secret-key"),
      });
      await expect(
        verifyAuditLog({
          projectId: setup.projectId,
          apiKeyId: setup.apiKeyId,
          resourceType: "externalMediaStorageIntegration",
          resourceId: setup.projectId,
          action: "update",
        }),
      ).resolves.toBeDefined();

      verifyToolAnnotations(deleteExternalMediaStorageTool, {
        destructiveHint: true,
      });
      await expect(
        handleDeleteExternalMediaStorage({}, setup.context),
      ).resolves.toEqual({ success: true });
      await expect(
        verifyAuditLog({
          projectId: setup.projectId,
          apiKeyId: setup.apiKeyId,
          resourceType: "externalMediaStorageIntegration",
          resourceId: setup.projectId,
          action: "delete",
        }),
      ).resolves.toBeDefined();
    });

    it("rejects a loopback endpoint without persisting it", async () => {
      const setup = await createMcpTestSetup();
      await prisma.organization.update({
        where: { id: setup.context.orgId },
        data: { cloudConfig: { plan: "Enterprise" } },
      });
      // HTTPS passes Cloud's protocol check, so this pins the loopback block
      // in both deployment modes.
      await expect(
        handleConfigureExternalMediaStorage(
          {
            type: "S3_COMPATIBLE",
            bucketName: "media-bucket",
            endpoint: "https://127.0.0.1:9000",
            region: "us-east-1",
            accessKeyId: "test-access-key",
            secretAccessKey: "test-secret-key",
            forcePathStyle: true,
          },
          setup.context,
        ),
      ).rejects.toThrow("Blocked IP address detected");
      await expect(
        prisma.externalMediaStorageIntegration.findUnique({
          where: { projectId: setup.projectId },
        }),
      ).resolves.toBeNull();
    });
  });

  describe("in-app-agent protected prompt labels", () => {
    it.each([
      {
        name: "rejects adding production with a MEMBER in-app-agent key",
        role: Role.MEMBER,
        inAppAgent: true,
        labels: ["production"],
        expectForbidden: true,
      },
      {
        name: "allows a MEMBER in-app-agent key to add a non-protected label",
        role: Role.MEMBER,
        inAppAgent: true,
        labels: ["staging"],
        expectForbidden: false,
      },
      {
        name: "allows an ADMIN in-app-agent key to add production",
        role: Role.ADMIN,
        inAppAgent: true,
        labels: ["production"],
        expectForbidden: false,
      },
      {
        name: "allows a regular project API key to add production",
        inAppAgent: false,
        labels: ["production"],
        expectForbidden: false,
      },
    ] as const)("$name", async (testCase) => {
      const setup = await createMcpTestSetup();
      await protectPromptLabel({
        projectId: setup.projectId,
        label: "production",
      });

      let context = setup.context;
      if (testCase.inAppAgent) {
        const { userId } = await createUserWithOrgRole({
          orgId: setup.orgId,
          role: testCase.role,
        });
        ({ context } = await createInAppAgentMcpContext({
          projectId: setup.projectId,
          orgId: setup.orgId,
          createdByUserId: userId,
        }));
      }

      const promptName = `protected-labels-${nanoid()}`;
      await createPromptInDb({
        name: promptName,
        prompt: "Test",
        projectId: setup.projectId,
        labels: [],
        version: 1,
      });

      const update = handleUpdatePromptLabels(
        {
          name: promptName,
          version: 1,
          newLabels: [...testCase.labels],
        },
        context,
      );

      if (testCase.expectForbidden) {
        await expect(update).rejects.toMatchObject({
          name: "ForbiddenError",
          httpCode: 403,
          message:
            "You don't have permission to add/remove a protected label to/from a prompt. Please contact your project admin for assistance.\n\n Protected labels are: production",
        });

        const prompt = await prisma.prompt.findFirst({
          where: {
            projectId: setup.projectId,
            name: promptName,
            version: 1,
          },
        });
        for (const label of testCase.labels) {
          expect(prompt?.labels).not.toContain(label);
        }
      } else {
        await expect(update).resolves.toMatchObject({
          labels: expect.arrayContaining([...testCase.labels]),
        });
      }
    });

    it("rejects removing production with a MEMBER in-app-agent key", async () => {
      const setup = await createMcpTestSetup();
      await protectPromptLabel({
        projectId: setup.projectId,
        label: "production",
      });
      const { userId } = await createUserWithOrgRole({
        orgId: setup.orgId,
        role: Role.MEMBER,
      });
      const { context } = await createInAppAgentMcpContext({
        projectId: setup.projectId,
        orgId: setup.orgId,
        createdByUserId: userId,
      });
      const promptName = `protected-remove-${nanoid()}`;
      await createPromptInDb({
        name: promptName,
        prompt: "Test",
        projectId: setup.projectId,
        labels: ["production"],
        version: 1,
      });

      await expect(
        handleUpdatePromptLabels(
          { name: promptName, version: 1, removeLabels: ["production"] },
          context,
        ),
      ).rejects.toMatchObject({ name: "ForbiddenError", httpCode: 403 });

      const prompt = await prisma.prompt.findFirst({
        where: { projectId: setup.projectId, name: promptName, version: 1 },
      });
      expect(prompt?.labels).toContain("production");
    });

    it("rejects creating a prompt with a custom protected label using a MEMBER in-app-agent key", async () => {
      const setup = await createMcpTestSetup();
      const protectedLabel = "release-gate";
      await protectPromptLabel({
        projectId: setup.projectId,
        label: protectedLabel,
      });
      const { userId } = await createUserWithOrgRole({
        orgId: setup.orgId,
        role: Role.MEMBER,
      });
      const { context } = await createInAppAgentMcpContext({
        projectId: setup.projectId,
        orgId: setup.orgId,
        createdByUserId: userId,
      });
      const promptName = `member-create-protected-${nanoid()}`;

      await expect(
        handleCreateTextPrompt(
          {
            name: promptName,
            prompt: "Protected create",
            labels: [protectedLabel],
          },
          context,
        ),
      ).rejects.toMatchObject({
        name: "ForbiddenError",
        httpCode: 403,
        message: `You don't have permission to create a prompt with a protected label. Please contact your project admin for assistance.\n\n Protected labels are: ${protectedLabel}`,
      });

      await expect(
        prisma.prompt.findFirst({
          where: { projectId: setup.projectId, name: promptName },
        }),
      ).resolves.toBeNull();
    });

    it("rejects adding production when the in-app-agent key has no creator", async () => {
      const setup = await createMcpTestSetup();
      await protectPromptLabel({
        projectId: setup.projectId,
        label: "production",
      });
      const { context } = await createInAppAgentMcpContext({
        projectId: setup.projectId,
        orgId: setup.orgId,
      });
      const promptName = `missing-creator-${nanoid()}`;

      await createPromptInDb({
        name: promptName,
        prompt: "Test",
        projectId: setup.projectId,
        labels: [],
        version: 1,
      });

      await expect(
        handleUpdatePromptLabels(
          {
            name: promptName,
            version: 1,
            newLabels: ["production"],
          },
          context,
        ),
      ).rejects.toMatchObject({
        name: "ForbiddenError",
        httpCode: 403,
        message:
          "You don't have permission to add/remove a protected label to/from a prompt. Please contact your project admin for assistance.\n\n Protected labels are: production",
      });
    });
  });
});
