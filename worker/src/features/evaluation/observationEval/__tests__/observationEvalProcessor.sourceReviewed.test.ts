import { randomUUID } from "crypto";
import Decimal from "decimal.js";
import { describe, expect, it } from "vitest";
import { LLMAdapter } from "@langfuse/shared";
import { prisma } from "@langfuse/shared/src/db";
import { createOrgProjectAndApiKey } from "@langfuse/shared/src/server";
import { processEval } from "../observationEvalProcessor";
import { createTestObservation } from "./fixtures";
import { createMockEvalExecutionDeps } from "../../evalExecutionDeps";

describe("processEval unreviewed reference scoring", () => {
  it("cancels unreviewed snapshot evals and scores reviewed versions", async () => {
    const { projectId } = await createOrgProjectAndApiKey();
    const datasetId = randomUUID();
    const datasetItemId = randomUUID();
    const validFromV1 = new Date("2024-01-01T00:00:00.000Z");
    const validFromV2 = new Date("2024-06-01T00:00:00.000Z");

    await prisma.dataset.create({
      data: {
        id: datasetId,
        name: `unreviewed-ref-${randomUUID()}`,
        projectId,
      },
    });
    await prisma.datasetItem.create({
      data: {
        id: datasetItemId,
        projectId,
        datasetId,
        input: { input: "timeout" },
        expectedOutput: { expected_output: "ERROR: request timed out" },
        sourceReviewed: false,
        validFrom: validFromV1,
        validTo: validFromV2,
      },
    });
    await prisma.datasetItem.create({
      data: {
        id: datasetItemId,
        projectId,
        datasetId,
        input: { input: "timeout" },
        expectedOutput: { expected_output: "ERROR: request timed out" },
        sourceReviewed: true,
        validFrom: validFromV2,
        validTo: null,
      },
    });

    const createRule = async (params: {
      scoreName: string;
      variableMapping: unknown;
      vars: string[];
    }) => {
      const config = await prisma.jobConfiguration.create({
        data: {
          projectId,
          jobType: "EVAL",
          status: "ACTIVE",
          scoreName: params.scoreName,
          filter: [],
          targetObject: "event",
          variableMapping: params.variableMapping as object,
          sampling: new Decimal("1"),
          delay: 0,
        },
      });
      const evaluator = await prisma.evaluator.create({
        data: {
          projectId,
          name: params.scoreName,
          type: "LLM_AS_JUDGE",
          versions: {
            create: {
              version: 1,
              prompt: "Compare {{output}} with {{expected_output}}",
              model: "gpt-3.5-turbo",
              provider: "openai",
              modelParams: {},
              vars: params.vars,
              variableMapping: params.variableMapping as object,
              outputDefinition: {
                reasoning: "Please explain your reasoning",
                score: "Please provide a score between 0 and 1",
              },
            },
          },
        },
      });
      await prisma.evaluationRule.create({
        data: {
          id: config.id,
          projectId,
          name: params.scoreName,
          status: "ACTIVE",
          targetObject: "event",
          filter: [],
          sampling: new Decimal("1"),
          delay: 0,
          assignments: {
            create: {
              projectId,
              evaluatorId: evaluator.id,
              variableMapping: params.variableMapping as object,
            },
          },
        },
      });
      return config;
    };

    const referenceRule = await createRule({
      scoreName: `reference-${randomUUID()}`,
      vars: ["output", "expected_output"],
      variableMapping: [
        { templateVariable: "output", selectedColumnId: "output" },
        {
          templateVariable: "expected_output",
          selectedColumnId: "experimentItemExpectedOutput",
        },
      ],
    });
    const outputOnlyRule = await createRule({
      scoreName: `output-${randomUUID()}`,
      vars: ["output"],
      variableMapping: [
        { templateVariable: "output", selectedColumnId: "output" },
      ],
    });

    let observationVersion: string | null = null;

    const deps = {
      downloadObservationFromS3: async () =>
        JSON.stringify(
          createTestObservation({
            project_id: projectId,
            experiment_id: "exp-1",
            experiment_item_id: datasetItemId,
            experiment_item_version: observationVersion,
            experiment_item_expected_output: "ERROR: request timed out",
            output: '{"response": "ERROR: request timed out"}',
          }),
        ),
      evalExecutionDeps: createMockEvalExecutionDeps({
        fetchModelConfig: async () => ({
          valid: true,
          config: {
            provider: "openai",
            model: "gpt-3.5-turbo",
            adapter: LLMAdapter.OpenAI,
            apiKey: { id: "k", adapter: "openai", secretKey: "sk-test" },
            modelParams: {},
          },
        }),
        callLLM: async () => ({
          score: 1,
          reasoning: "The output matches the expected reference.",
        }),
        updateJobExecution: async ({ id, projectId: pid, data }) => {
          await prisma.jobExecution.update({
            where: { id, projectId: pid },
            data,
          });
        },
      }),
    };

    const runJob = async (params: {
      jobConfigurationId: string;
      version: string | null;
    }) => {
      observationVersion = params.version;
      const job = await prisma.jobExecution.create({
        data: {
          id: randomUUID(),
          projectId,
          jobConfigurationId: params.jobConfigurationId,
          status: "PENDING",
          startTime: new Date(),
          jobInputObservationId: `obs-${randomUUID()}`,
        },
      });
      const outcome = await processEval({
        event: {
          projectId,
          jobExecutionId: job.id,
          observationS3Path: "memory://observation",
        },
        deps,
      });
      const updated = await prisma.jobExecution.findUniqueOrThrow({
        where: { id: job.id, projectId },
      });
      return { outcome, status: updated.status };
    };

    await expect(
      runJob({
        jobConfigurationId: referenceRule.id,
        version: validFromV1.toISOString(),
      }),
    ).resolves.toEqual({ outcome: "cancelled", status: "CANCELLED" });

    await expect(
      runJob({
        jobConfigurationId: referenceRule.id,
        version: "2000-01-01T00:00:00.000Z",
      }),
    ).resolves.toEqual({ outcome: "cancelled", status: "CANCELLED" });

    await expect(
      runJob({
        jobConfigurationId: referenceRule.id,
        version: validFromV2.toISOString(),
      }),
    ).resolves.toEqual({ outcome: "completed", status: "COMPLETED" });

    await expect(
      runJob({
        jobConfigurationId: outputOnlyRule.id,
        version: validFromV1.toISOString(),
      }),
    ).resolves.toEqual({ outcome: "completed", status: "COMPLETED" });
  }, 20_000);
});
