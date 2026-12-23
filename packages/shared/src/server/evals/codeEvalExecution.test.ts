import { describe, expect, it } from "vitest";
import { TRANSCRIPT_EVAL_COLUMN } from "../../features/evals/traceTranscriptEval";
import {
  CodeEvalDispatcherError,
  CodeEvalDispatcherErrorCodes,
  type CodeEvalPayload,
  type CodeEvalRuntimeLanguage,
  type DispatchInput,
} from "./codeEvalDispatcherTypes";
import { runCodeBasedEvaluationDispatch } from "./codeEvalExecution";

const OLD_RUNNER_TRACE_MESSAGE =
  "This code evaluator runtime does not support trace evaluators. Update the code eval runners.";
const OLD_RUNNER_SESSION_MESSAGE =
  "This code evaluator runtime does not support session evaluators. Update the code eval runners.";

function dispatchParams(
  language: CodeEvalRuntimeLanguage,
  targetType: CodeEvalPayload["targetType"],
  dispatch: (input: DispatchInput) => Promise<never>,
) {
  return {
    dispatcher: { name: "test", dispatch },
    organizationId: "org-1",
    projectId: "project-1",
    executionTraceId: "trace-1",
    jobExecutionId: "job-1",
    evaluator: { id: "evaluator-1" },
    version: { sourceCode: "", sourceCodeLanguage: language },
    targetType,
    traceName: "test",
    metadata: {},
  };
}

async function userCodeErrorMessage(
  language: CodeEvalRuntimeLanguage,
  targetType: CodeEvalPayload["targetType"],
  runnerMessage: string,
) {
  const outcome = await runCodeBasedEvaluationDispatch({
    ...dispatchParams(language, targetType, async () => {
      throw new CodeEvalDispatcherError(runnerMessage, {
        code: CodeEvalDispatcherErrorCodes.USER_CODE_ERROR,
      });
    }),
    extractedVariables: [],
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
      OLD_RUNNER_TRACE_MESSAGE,
    );
    expect(
      await userCodeErrorMessage("PYTHON", "trace", missingTargetType),
    ).toBe(OLD_RUNNER_TRACE_MESSAGE);
    expect(
      await userCodeErrorMessage("PYTHON", "observation", missingTrace),
    ).toBe(missingTrace);
    expect(
      await userCodeErrorMessage("TYPESCRIPT", "trace", missingTrace),
    ).toBe(missingTrace);
  });

  it("explains an old Python runner's missing session context on session runs only", async () => {
    const missingSession =
      "AttributeError: 'EvaluationContext' object has no attribute 'session' (line 2)";
    const missingTargetType =
      "AttributeError: 'EvaluationContext' object has no attribute 'target_type'";

    expect(
      await userCodeErrorMessage("PYTHON", "session", missingSession),
    ).toBe(OLD_RUNNER_SESSION_MESSAGE);
    expect(
      await userCodeErrorMessage("PYTHON", "session", missingTargetType),
    ).toBe(OLD_RUNNER_SESSION_MESSAGE);
    expect(await userCodeErrorMessage("PYTHON", "trace", missingSession)).toBe(
      missingSession,
    );
    expect(
      await userCodeErrorMessage("TYPESCRIPT", "session", missingSession),
    ).toBe(missingSession);
  });

  it("sends a session run's threads as a session payload", async () => {
    const threads = [
      { messages: [{ role: "user", parts: [{ type: "text", text: "hi" }] }] },
    ];
    let payload: DispatchInput["payload"] | undefined;

    await runCodeBasedEvaluationDispatch({
      ...dispatchParams("PYTHON", "session", async (input) => {
        payload = input.payload;
        throw new Error("captured");
      }),
      extractedVariables: [{ var: TRANSCRIPT_EVAL_COLUMN, value: threads }],
    });

    expect(payload).toEqual({ targetType: "session", session: { threads } });
  });
});
