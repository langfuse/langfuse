import { describe, expect, it } from "vitest";
import {
  CodeEvalDispatcherError,
  CodeEvalDispatcherErrorCodes,
  type CodeEvalPayload,
  type CodeEvalRuntimeLanguage,
} from "./codeEvalDispatcherTypes";
import { runCodeBasedEvaluationDispatch } from "./codeEvalExecution";

const OLD_RUNNER_MESSAGE =
  "This code evaluator runtime does not support trace evaluators. Update the code eval runners.";

async function userCodeErrorMessage(
  language: CodeEvalRuntimeLanguage,
  targetType: CodeEvalPayload["targetType"],
  runnerMessage: string,
) {
  const outcome = await runCodeBasedEvaluationDispatch({
    dispatcher: {
      name: "test",
      dispatch: async () => {
        throw new CodeEvalDispatcherError(runnerMessage, {
          code: CodeEvalDispatcherErrorCodes.USER_CODE_ERROR,
        });
      },
    },
    organizationId: "org-1",
    projectId: "project-1",
    executionTraceId: "trace-1",
    jobExecutionId: "job-1",
    evaluator: { id: "evaluator-1" },
    version: { sourceCode: "", sourceCodeLanguage: language },
    targetType,
    extractedVariables: [],
    traceName: "test",
    metadata: {},
  });
  return outcome.success ? null : outcome.error.message;
}

describe("runCodeBasedEvaluationDispatch", () => {
  it("explains an old Python runner's missing trace context on trace runs only", async () => {
    const missingTrace =
      "AttributeError: 'EvaluationContext' object has no attribute 'trace' (line 2)";
    const missingTargetType =
      "AttributeError: 'EvaluationContext' object has no attribute 'target_type'";

    expect(await userCodeErrorMessage("PYTHON", "trace", missingTrace)).toBe(
      OLD_RUNNER_MESSAGE,
    );
    expect(
      await userCodeErrorMessage("PYTHON", "trace", missingTargetType),
    ).toBe(OLD_RUNNER_MESSAGE);
    expect(
      await userCodeErrorMessage("PYTHON", "observation", missingTrace),
    ).toBe(missingTrace);
    expect(
      await userCodeErrorMessage("TYPESCRIPT", "trace", missingTrace),
    ).toBe(missingTrace);
  });
});
