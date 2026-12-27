import { EvalTargetObject, EvalTemplateType } from "@langfuse/shared";
import type * as SharedServer from "@langfuse/shared/src/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getEvaluatorDefinitionPreflightError: vi.fn(),
  getLLMErrorInfo: vi.fn(),
  isCodeEvalEnabled: vi.fn(),
  isCodeEvalSourceCodeLanguageSupported: vi.fn(),
}));

vi.mock("@langfuse/shared/src/server", async (importOriginal) => {
  const actual = await importOriginal<typeof SharedServer>();
  return {
    ...actual,
    getLLMErrorInfo: (error: unknown) =>
      mocks.getLLMErrorInfo(error) ?? actual.getLLMErrorInfo(error),
  };
});

vi.mock("@/src/features/evals/server/evaluator-preflight", () => ({
  getEvaluatorDefinitionPreflightError:
    mocks.getEvaluatorDefinitionPreflightError,
}));

vi.mock("@/src/features/evals/server/isCodeEvalEnabled", () => ({
  isCodeEvalEnabled: mocks.isCodeEvalEnabled,
  isCodeEvalSourceCodeLanguageSupported:
    mocks.isCodeEvalSourceCodeLanguageSupported,
}));

import {
  assertCompleteEvaluatorVariableMapping,
  assertEvaluatorConfigurationValid,
} from "@/src/features/evals/v2/server/evaluators/evaluatorValidation";
import {
  EvaluatorConfigurationError,
  EvaluatorModelConfigurationError,
} from "@/src/features/evals/v2/server/evaluators/evaluatorErrors";
import { toStructuredPublicApiError } from "@/src/features/public-api/server/structuredPublicApiErrorContract";
import {
  CreateEvaluatorSchema,
  ListEvaluatorsSchema,
} from "@/src/features/evals/v2/server/evaluators/evaluatorTypes";

describe("evaluator configuration validation", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.isCodeEvalEnabled.mockReturnValue(true);
    mocks.isCodeEvalSourceCodeLanguageSupported.mockReturnValue(true);
    mocks.getEvaluatorDefinitionPreflightError.mockResolvedValue(null);
  });

  it("accepts evaluator names longer than 200 characters", () => {
    expect(
      CreateEvaluatorSchema.safeParse({
        projectId: "project-id",
        name: "e".repeat(201),
        description: null,
        definition: {
          type: EvalTemplateType.LLM_AS_JUDGE,
          promptMessages: [{ role: "user", content: "Judge {{output}}" }],
          modelConfig: null,
          variableMapping: null,
          outputDefinition: {
            dataType: "NUMERIC",
            score: { description: "Quality" },
            reasoning: { description: "Reasoning" },
          },
        },
      }).success,
    ).toBe(true);
  });

  it("requires prompt messages at the evaluator API boundary", () => {
    expect(
      CreateEvaluatorSchema.safeParse({
        projectId: "project-id",
        name: "Legacy prompt evaluator",
        description: null,
        definition: {
          type: EvalTemplateType.LLM_AS_JUDGE,
          prompt: "Judge {{output}}",
          modelConfig: null,
          variableMapping: null,
          outputDefinition: {
            dataType: "NUMERIC",
            score: { description: "Quality" },
            reasoning: { description: "Reasoning" },
          },
        },
      }).success,
    ).toBe(false);
  });

  it("accepts text filters for evaluator models", () => {
    expect(
      ListEvaluatorsSchema.safeParse({
        projectId: "project-id",
        filter: [
          {
            column: "model",
            type: "string",
            operator: "contains",
            value: "gpt",
          },
        ],
      }).success,
    ).toBe(true);
  });

  it("validates deployment capabilities and the selected evaluator model", async () => {
    const codeDefinition = {
      type: EvalTemplateType.CODE,
      sourceCode: "return 1;",
      sourceCodeLanguage: "TYPESCRIPT" as const,
    };

    mocks.isCodeEvalEnabled.mockReturnValueOnce(false);
    await expect(
      assertEvaluatorConfigurationValid({
        projectId: "project-id",
        name: "Code evaluator",
        definition: codeDefinition,
      }),
    ).rejects.toThrow("Code evaluations are not enabled");

    mocks.isCodeEvalSourceCodeLanguageSupported.mockReturnValueOnce(false);
    await expect(
      assertEvaluatorConfigurationValid({
        projectId: "project-id",
        name: "Code evaluator",
        definition: codeDefinition,
      }),
    ).rejects.toThrow("language is not supported");

    await expect(
      assertEvaluatorConfigurationValid({
        projectId: "project-id",
        name: "LLM evaluator",
        definition: {
          type: EvalTemplateType.LLM_AS_JUDGE,
          promptMessages: [{ role: "user", content: "Judge {{output}}" }],
          provider: null,
          model: null,
          modelParams: null,
          vars: ["output"],
          variableMapping: null,
          outputDefinition: {
            dataType: "NUMERIC",
            score: { description: "Quality" },
            reasoning: { description: "Reasoning" },
          },
        },
      }),
    ).resolves.toBeUndefined();

    expect(mocks.getEvaluatorDefinitionPreflightError).toHaveBeenCalledOnce();
  });

  it("returns a precondition error without blocking the evaluator when model validation times out", async () => {
    mocks.getEvaluatorDefinitionPreflightError.mockRejectedValue(
      new DOMException(
        "The operation was aborted due to timeout",
        "TimeoutError",
      ),
    );

    const error = await assertEvaluatorConfigurationValid({
      projectId: "project-id",
      name: "LLM evaluator",
      definition: {
        type: EvalTemplateType.LLM_AS_JUDGE,
        promptMessages: [{ role: "user", content: "Judge {{output}}" }],
        provider: null,
        model: null,
        modelParams: null,
        vars: ["output"],
        variableMapping: null,
        outputDefinition: {
          dataType: "NUMERIC",
          score: { description: "Quality" },
          reasoning: { description: "Reasoning" },
        },
      },
    }).catch((error: unknown) => error);

    expect(error).toBeInstanceOf(EvaluatorConfigurationError);
    expect(error).not.toBeInstanceOf(EvaluatorModelConfigurationError);
    expect(toStructuredPublicApiError(error)).toMatchObject({
      httpCode: 412,
      code: "invalid_request",
      message:
        "The model did not respond within 95 seconds during evaluator validation. The evaluator was not saved. Retry or check your LLM connection and model settings.",
    });
  });

  it.each([
    {
      kind: "abort",
      error: new DOMException("The operation was aborted", "AbortError"),
      errorInfo: undefined,
    },
    {
      kind: "provider rate limit",
      error: new Error("Rate limit reached"),
      errorInfo: { kind: "provider", statusCode: 429, isRetryable: true },
    },
    {
      kind: "retryable provider server error",
      error: new Error("Service unavailable"),
      errorInfo: { kind: "provider", statusCode: 503, isRetryable: true },
    },
  ])(
    "returns a precondition error without blocking the evaluator for $kind",
    async ({ error: preflightError, errorInfo }) => {
      mocks.getEvaluatorDefinitionPreflightError.mockRejectedValue(
        preflightError,
      );
      mocks.getLLMErrorInfo.mockReturnValue(errorInfo);

      const error = await assertEvaluatorConfigurationValid({
        projectId: "project-id",
        name: "LLM evaluator",
        definition: {
          type: EvalTemplateType.LLM_AS_JUDGE,
          promptMessages: [{ role: "user", content: "Judge {{output}}" }],
          provider: null,
          model: null,
          modelParams: null,
          vars: ["output"],
          variableMapping: null,
          outputDefinition: {
            dataType: "NUMERIC",
            score: { description: "Quality" },
            reasoning: { description: "Reasoning" },
          },
        },
      }).catch((error: unknown) => error);

      expect(error).toBeInstanceOf(EvaluatorConfigurationError);
      expect(error).not.toBeInstanceOf(EvaluatorModelConfigurationError);
      expect(toStructuredPublicApiError(error)).toMatchObject({
        httpCode: 412,
        code: "invalid_request",
        message: expect.stringContaining("The evaluator was not saved. Retry"),
      });
    },
  );

  it("keeps unknown preflight failures as internal errors without exposing their messages", async () => {
    const transientError = new Error("sensitive internal detail");
    mocks.getEvaluatorDefinitionPreflightError.mockRejectedValue(
      transientError,
    );

    await expect(
      assertEvaluatorConfigurationValid({
        projectId: "project-id",
        name: "LLM evaluator",
        definition: {
          type: EvalTemplateType.LLM_AS_JUDGE,
          promptMessages: [{ role: "user", content: "Judge {{output}}" }],
          provider: null,
          model: null,
          modelParams: null,
          vars: ["output"],
          variableMapping: null,
          outputDefinition: {
            dataType: "NUMERIC",
            score: { description: "Quality" },
            reasoning: { description: "Reasoning" },
          },
        },
      }),
    ).rejects.toBe(transientError);
    expect(toStructuredPublicApiError(transientError)).toMatchObject({
      httpCode: 500,
      code: "internal_error",
      message: "Internal Server Error",
    });
  });

  it("preserves permanent model-configuration errors for blocked evaluator persistence", async () => {
    mocks.getEvaluatorDefinitionPreflightError.mockResolvedValue(
      "The configured model is unavailable",
    );

    await expect(
      assertEvaluatorConfigurationValid({
        projectId: "project-id",
        name: "LLM evaluator",
        definition: {
          type: EvalTemplateType.LLM_AS_JUDGE,
          promptMessages: [{ role: "user", content: "Judge {{output}}" }],
          provider: null,
          model: null,
          modelParams: null,
          vars: ["output"],
          variableMapping: null,
          outputDefinition: {
            dataType: "NUMERIC",
            score: { description: "Quality" },
            reasoning: { description: "Reasoning" },
          },
        },
      }),
    ).rejects.toBeInstanceOf(EvaluatorModelConfigurationError);
  });

  // The schema is the only boundary that can see a caller-supplied mapping:
  // every consumer of `assertEvaluatorConfigurationValid` hands it a parsed
  // definition, so a code evaluator can never carry one by the time it runs.
  it.each([null, [{ templateVariable: "input", selectedColumnId: "input" }]])(
    "rejects code evaluator definitions carrying a variable mapping (%j)",
    (variableMapping) => {
      expect(
        CreateEvaluatorSchema.safeParse({
          projectId: "project-id",
          name: "Code evaluator",
          description: null,
          definition: {
            type: EvalTemplateType.CODE,
            sourceCode: "return 1;",
            sourceCodeLanguage: "TYPESCRIPT" as const,
            variableMapping,
          },
        }).success,
      ).toBe(false);
    },
  );

  it("rejects system messages after the first prompt message", async () => {
    const definition = {
      type: EvalTemplateType.LLM_AS_JUDGE,
      promptMessages: [
        { role: "user" as const, content: "Judge {{output}}" },
        { role: "system" as const, content: "Be strict" },
      ],
      provider: null,
      model: null,
      modelParams: null,
      vars: ["output"],
      variableMapping: null,
      outputDefinition: {
        version: 2 as const,
        dataType: "NUMERIC" as const,
        score: { description: "Quality" },
        reasoning: { description: "Reasoning" },
      },
    };

    expect(
      CreateEvaluatorSchema.safeParse({
        projectId: "project-id",
        name: "LLM evaluator",
        description: null,
        definition,
      }).success,
    ).toBe(false);

    await expect(
      assertEvaluatorConfigurationValid({
        projectId: "project-id",
        name: "LLM evaluator",
        definition,
      }),
    ).rejects.toThrow(
      "System messages are only allowed as the first prompt message",
    );
  });

  it("rejects empty prompt messages", async () => {
    const definition = {
      type: EvalTemplateType.LLM_AS_JUDGE,
      promptMessages: [
        { role: "user" as const, content: "Judge {{output}}" },
        { role: "assistant" as const, content: "   " },
      ],
      provider: null,
      model: null,
      modelParams: null,
      vars: ["output"],
      variableMapping: null,
      outputDefinition: {
        version: 2 as const,
        dataType: "NUMERIC" as const,
        score: { description: "Quality" },
        reasoning: { description: "Reasoning" },
      },
    };

    expect(
      CreateEvaluatorSchema.safeParse({
        projectId: "project-id",
        name: "LLM evaluator",
        description: null,
        definition,
      }).success,
    ).toBe(false);

    await expect(
      assertEvaluatorConfigurationValid({
        projectId: "project-id",
        name: "LLM evaluator",
        definition,
      }),
    ).rejects.toThrow("Add content to every prompt message before saving.");
  });

  it("rejects evaluator variables that do not match the prompt", async () => {
    await expect(
      assertEvaluatorConfigurationValid({
        projectId: "project-id",
        name: "LLM evaluator",
        definition: {
          type: EvalTemplateType.LLM_AS_JUDGE,
          promptMessages: [
            { role: "user", content: "Judge {{input}} and {{output}}" },
          ],
          provider: null,
          model: null,
          modelParams: null,
          vars: ["output"],
          variableMapping: null,
          outputDefinition: {
            dataType: "NUMERIC",
            score: { description: "Quality" },
            reasoning: { description: "Reasoning" },
          },
        },
      }),
    ).rejects.toThrow("Evaluator variables must match the prompt variables");
  });

  it("rejects mappings that reference variables not in the prompt", async () => {
    await expect(
      assertEvaluatorConfigurationValid({
        projectId: "project-id",
        name: "LLM evaluator",
        definition: {
          type: EvalTemplateType.LLM_AS_JUDGE,
          promptMessages: [{ role: "user", content: "Judge {{output}}" }],
          provider: null,
          model: null,
          modelParams: null,
          vars: ["output"],
          variableMapping: [
            { templateVariable: "output", selectedColumnId: "output" },
            {
              templateVariable: "item_metadata",
              selectedColumnId: "experimentItemMetadata",
            },
          ],
          outputDefinition: {
            dataType: "NUMERIC",
            score: { description: "Quality" },
            reasoning: { description: "Reasoning" },
          },
        },
      }),
    ).rejects.toThrow(
      "Mappings reference unknown evaluator variables: item_metadata",
    );
  });

  it("rejects mappings that reference unknown columns", async () => {
    const definitionWithColumn = (selectedColumnId: string) => ({
      type: EvalTemplateType.LLM_AS_JUDGE,
      promptMessages: [
        { role: "user" as const, content: "Judge {{expected_output}}" },
      ],
      provider: null,
      model: null,
      modelParams: null,
      vars: ["expected_output"],
      variableMapping: [
        { templateVariable: "expected_output", selectedColumnId },
      ],
      outputDefinition: {
        dataType: "NUMERIC" as const,
        score: { description: "Quality" },
        reasoning: { description: "Reasoning" },
      },
    });

    await expect(
      assertEvaluatorConfigurationValid({
        projectId: "project-id",
        name: "LLM evaluator",
        definition: definitionWithColumn("expected_output"),
      }),
    ).rejects.toThrow(
      'Variable "expected_output" maps to unknown column "expected_output"',
    );
    await expect(
      assertEvaluatorConfigurationValid({
        projectId: "project-id",
        name: "LLM evaluator",
        definition: definitionWithColumn("threads"),
      }),
    ).resolves.toBeUndefined();
  });

  it("only accepts the columns of the mapping target", () => {
    const mapping = (selectedColumnId: string) => ({
      promptVariables: ["conversation"],
      variableMapping: [{ templateVariable: "conversation", selectedColumnId }],
    });

    expect(() =>
      assertCompleteEvaluatorVariableMapping({
        ...mapping("threads"),
        targetObject: EvalTargetObject.EVENT,
      }),
    ).toThrow('Variable "conversation" maps to unknown column "threads"');
    expect(() =>
      assertCompleteEvaluatorVariableMapping({
        ...mapping("input"),
        targetObject: EvalTargetObject.TRACE_TRANSCRIPT,
      }),
    ).toThrow('Variable "conversation" maps to unknown column "input"');
    expect(() =>
      assertCompleteEvaluatorVariableMapping({
        ...mapping("threads"),
        targetObject: EvalTargetObject.TRACE_TRANSCRIPT,
      }),
    ).not.toThrow();
  });

  it("rejects incomplete evaluator default mappings", async () => {
    await expect(
      assertEvaluatorConfigurationValid({
        projectId: "project-id",
        name: "LLM evaluator",
        definition: {
          type: EvalTemplateType.LLM_AS_JUDGE,
          promptMessages: [
            { role: "user", content: "Judge {{input}} and {{output}}" },
          ],
          provider: null,
          model: null,
          modelParams: null,
          vars: ["input", "output"],
          variableMapping: [
            { templateVariable: "output", selectedColumnId: "output" },
          ],
          outputDefinition: {
            dataType: "NUMERIC",
            score: { description: "Quality" },
            reasoning: { description: "Reasoning" },
          },
        },
      }),
    ).rejects.toThrow("Missing mappings for evaluator variables: input");
  });

  it("rejects evaluator default mappings that mix threads with observation columns", async () => {
    await expect(
      assertEvaluatorConfigurationValid({
        projectId: "project-id",
        name: "LLM evaluator",
        definition: {
          type: EvalTemplateType.LLM_AS_JUDGE,
          promptMessages: [
            { role: "user", content: "Judge {{conversation}} and {{output}}" },
          ],
          provider: null,
          model: null,
          modelParams: null,
          vars: ["conversation", "output"],
          variableMapping: [
            { templateVariable: "conversation", selectedColumnId: "threads" },
            { templateVariable: "output", selectedColumnId: "output" },
          ],
          outputDefinition: {
            dataType: "NUMERIC",
            score: { description: "Quality" },
            reasoning: { description: "Reasoning" },
          },
        },
      }),
    ).rejects.toThrow(
      'Variable mapping mixes trace ("conversation") with observation columns ("output")',
    );
  });

  it("rejects unsupported JSONPath expressions in variable mappings", async () => {
    await expect(
      assertEvaluatorConfigurationValid({
        projectId: "project-id",
        name: "LLM evaluator",
        definition: {
          type: EvalTemplateType.LLM_AS_JUDGE,
          promptMessages: [{ role: "user", content: "Judge {{input}}" }],
          provider: null,
          model: null,
          modelParams: null,
          vars: ["input"],
          variableMapping: [
            {
              templateVariable: "input",
              selectedColumnId: "input",
              jsonSelector: '$.messages[?(@.id[2] == "HumanMessage")]',
            },
          ],
          outputDefinition: {
            dataType: "NUMERIC",
            score: { description: "Quality" },
            reasoning: { description: "Reasoning" },
          },
        },
      }),
    ).rejects.toThrow(
      "Filter expressions ([?...]) are not supported and will not be applied.",
    );
  });
});
