import { describe, expect, it } from "vitest";
import {
  CodeEvalDispatcherError,
  LocalCodeEvalDispatcher,
  type DispatchInput,
} from "@langfuse/shared/src/server";
import { TEXT_SCORE_MAX_LENGTH } from "../../../../../packages/shared/src/domain/scores";

const baseInput: Omit<DispatchInput, "runtime" | "code"> = {
  scope: {
    organizationId: "org-1",
    projectId: "project-1",
    evaluatorId: "evaluator-1",
  },
  execution: {
    jobExecutionId: "job-1",
  },
  payload: {
    observation: {
      input: { question: "2+2" },
      output: "4",
      metadata: { source: "test" },
      toolCalls: [],
    },
    experiment: {
      itemExpectedOutput: "4",
      itemMetadata: { difficulty: "easy" },
    },
  },
};

describe("LocalCodeEvalDispatcher", () => {
  it("executes TS-lite evaluate(ctx) functions in process", async () => {
    const dispatcher = new LocalCodeEvalDispatcher();

    const result = await dispatcher.dispatch({
      ...baseInput,
      runtime: { language: "TYPESCRIPT" },
      code: {
        source: `
          type EvaluationContext = {
            observation: { output: string };
            experiment: { itemExpectedOutput: string } | undefined;
          };
          function evaluate(ctx: EvaluationContext) {
            return {
              scores: [{ name: "match", value: ctx.observation.output === ctx.experiment?.itemExpectedOutput ? 1 : 0, dataType: "BOOLEAN" }],
            };
          }
        `,
      },
    });

    expect(result).toEqual({
      scores: [{ name: "match", value: 1, dataType: "BOOLEAN" }],
    });
  });

  it("exposes the supported Node-like evaluator globals", async () => {
    const dispatcher = new LocalCodeEvalDispatcher();

    const result = await dispatcher.dispatch({
      ...baseInput,
      runtime: { language: "TYPESCRIPT" },
      code: {
        source: `
          async function evaluate() {
            await new Promise((resolve) => setTimeout(resolve, 1));

            const encoded = new TextEncoder().encode(
              new URL("https://langfuse.com/docs").hostname,
            );
            const copy = structuredClone({ length: encoded.length });

            return {
              scores: [{ name: "encoded", value: copy.length, dataType: "NUMERIC" }],
            };
          }
        `,
      },
    });

    expect(result).toEqual({
      scores: [{ name: "encoded", value: 12, dataType: "NUMERIC" }],
    });
  });

  it("rejects unsupported TypeScript syntax with a docs link", async () => {
    const dispatcher = new LocalCodeEvalDispatcher();

    const promise = dispatcher.dispatch({
      ...baseInput,
      runtime: { language: "TYPESCRIPT" },
      code: {
        source: `
            enum MatchScore {
              Mismatch = 0,
              Match = 1,
            }

            function evaluate() {
              return { scores: [{ name: "match", value: MatchScore.Match }] };
            }
          `,
      },
    });

    await expect(promise).rejects.toMatchObject({
      code: "INVALID_SOURCE",
      retryable: false,
    } satisfies Partial<CodeEvalDispatcherError>);
    await expect(promise).rejects.toThrow(
      "See https://langfuse.com/docs/evaluation/evaluation-methods/code-evaluators for details.",
    );
  });

  it("rejects sources whose module throws at top level", async () => {
    const dispatcher = new LocalCodeEvalDispatcher();

    await expect(
      dispatcher.dispatch({
        ...baseInput,
        runtime: { language: "TYPESCRIPT" },
        code: { source: `throw new Error("top-level boom");` },
      }),
    ).rejects.toMatchObject({
      code: "INVALID_SOURCE",
      retryable: false,
    } satisfies Partial<CodeEvalDispatcherError>);
  });

  it("rejects sources missing an evaluate function", async () => {
    const dispatcher = new LocalCodeEvalDispatcher();

    await expect(
      dispatcher.dispatch({
        ...baseInput,
        runtime: { language: "TYPESCRIPT" },
        code: { source: `const evaluate = 42;` },
      }),
    ).rejects.toMatchObject({
      code: "INVALID_SOURCE",
      retryable: false,
    } satisfies Partial<CodeEvalDispatcherError>);
  });

  it("surfaces evaluator runtime throws as USER_CODE_ERROR", async () => {
    const dispatcher = new LocalCodeEvalDispatcher();

    await expect(
      dispatcher.dispatch({
        ...baseInput,
        runtime: { language: "TYPESCRIPT" },
        code: {
          source: `function evaluate() { throw new Error("boom"); }`,
        },
      }),
    ).rejects.toMatchObject({
      code: "USER_CODE_ERROR",
      retryable: false,
      message: expect.stringContaining("boom"),
    } satisfies Partial<CodeEvalDispatcherError>);
  });

  it("includes the error name for non-generic evaluator throws", async () => {
    const dispatcher = new LocalCodeEvalDispatcher();

    await expect(
      dispatcher.dispatch({
        ...baseInput,
        runtime: { language: "TYPESCRIPT" },
        code: {
          source: `function evaluate(ctx) { return ctx.observation.output.definitely.missing; }`,
        },
      }),
    ).rejects.toMatchObject({
      code: "USER_CODE_ERROR",
      retryable: false,
      message: expect.stringMatching(/^TypeError: /),
    } satisfies Partial<CodeEvalDispatcherError>);
  });

  it("exposes NotImplementedError as an Error subclass in the evaluator runtime", async () => {
    const dispatcher = new LocalCodeEvalDispatcher();

    const caughtResult = await dispatcher.dispatch({
      ...baseInput,
      runtime: { language: "TYPESCRIPT" },
      code: {
        source: `
          function evaluate() {
            const err = new NotImplementedError();
            return {
              scores: [
                {
                  name: "is_not_implemented_error",
                  value: err instanceof NotImplementedError && err instanceof Error,
                  dataType: "BOOLEAN",
                },
                {
                  name: "default_details",
                  value: \`\${err.name}: \${err.message}\`,
                  dataType: "TEXT",
                },
              ],
            };
          }
        `,
      },
    });

    expect(caughtResult).toEqual({
      scores: [
        { name: "is_not_implemented_error", value: 1, dataType: "BOOLEAN" },
        {
          name: "default_details",
          value: "NotImplementedError: Not implemented",
          dataType: "TEXT",
        },
      ],
    });

    await expect(
      dispatcher.dispatch({
        ...baseInput,
        runtime: { language: "TYPESCRIPT" },
        code: {
          source: `function evaluate() { throw new NotImplementedError("Not implemented to target observations"); }`,
        },
      }),
    ).rejects.toMatchObject({
      code: "USER_CODE_ERROR",
      retryable: false,
      message: "NotImplementedError: Not implemented to target observations",
    } satisfies Partial<CodeEvalDispatcherError>);
  });

  it("times out runaway evaluators", async () => {
    const dispatcher = new LocalCodeEvalDispatcher({ timeoutMs: 50 });

    await expect(
      dispatcher.dispatch({
        ...baseInput,
        runtime: { language: "TYPESCRIPT" },
        code: {
          source: `function evaluate() { while (true) {} }`,
        },
      }),
    ).rejects.toMatchObject({
      code: "TIMEOUT",
      retryable: false,
    } satisfies Partial<CodeEvalDispatcherError>);
  });

  it("times out async evaluators that never settle", async () => {
    const dispatcher = new LocalCodeEvalDispatcher({ timeoutMs: 10 });

    const result = await Promise.race([
      dispatcher
        .dispatch({
          ...baseInput,
          runtime: { language: "TYPESCRIPT" },
          code: {
            source: `
              async function evaluate() {
                await new Promise(() => {});
                return { scores: [{ name: "match", value: 1, dataType: "BOOLEAN" }] };
              }
            `,
          },
        })
        .catch((error: unknown) => error),
      new Promise((resolve) => setTimeout(() => resolve("test-timeout"), 100)),
    ]);

    expect(result).toBeInstanceOf(CodeEvalDispatcherError);
    expect(result).toMatchObject({
      code: "TIMEOUT",
      retryable: false,
    } satisfies Partial<CodeEvalDispatcherError>);
  });

  it("rejects Python evaluators", async () => {
    const dispatcher = new LocalCodeEvalDispatcher();

    await expect(
      dispatcher.dispatch({
        ...baseInput,
        runtime: { language: "PYTHON" },
        code: { source: "def evaluate(ctx): pass" },
      }),
    ).rejects.toThrow(CodeEvalDispatcherError);
  });

  it("accepts TEXT scores within the public ingestion length cap", async () => {
    const dispatcher = new LocalCodeEvalDispatcher();

    const source = `
      function evaluate() {
        return {
          scores: [{
            value: "reasoning fits within the limit",
            dataType: "TEXT",
            name: "judge-rationale",
          }],
        };
      }
    `;

    await expect(
      dispatcher.dispatch({
        ...baseInput,
        runtime: { language: "TYPESCRIPT" },
        code: { source },
      }),
    ).resolves.toEqual({
      scores: [
        {
          value: "reasoning fits within the limit",
          dataType: "TEXT",
          name: "judge-rationale",
        },
      ],
    });
  });

  it("accepts an evaluator that returns no scores", async () => {
    const dispatcher = new LocalCodeEvalDispatcher();

    await expect(
      dispatcher.dispatch({
        ...baseInput,
        runtime: { language: "TYPESCRIPT" },
        code: { source: "function evaluate() { return { scores: [] }; }" },
      }),
    ).resolves.toEqual({ scores: [] });
  });

  it("rejects TEXT scores that exceed the public ingestion length cap", async () => {
    const dispatcher = new LocalCodeEvalDispatcher();

    // Produce a TEXT value just over the public 500-char ingestion cap. The
    // dispatcher must surface this as a non-retryable INVALID_RESULT so the
    // job execution fails clearly instead of completing and then having the
    // score silently dropped by the ingestion consumer.
    const source = `
      function evaluate() {
        return {
          scores: [{
            value: "a".repeat(${TEXT_SCORE_MAX_LENGTH + 1}),
            dataType: "TEXT",
            name: "judge-rationale",
          }],
        };
      }
    `;

    await expect(
      dispatcher.dispatch({
        ...baseInput,
        runtime: { language: "TYPESCRIPT" },
        code: { source },
      }),
    ).rejects.toMatchObject({
      code: "INVALID_RESULT",
      retryable: false,
    } satisfies Partial<CodeEvalDispatcherError>);
  });

  it("includes a small invalid returned result as structured error data", async () => {
    const dispatcher = new LocalCodeEvalDispatcher();

    await expect(
      dispatcher.dispatch({
        ...baseInput,
        runtime: { language: "TYPESCRIPT" },
        code: { source: `function evaluate() { return { score: 1 }; }` },
      }),
    ).rejects.toMatchObject({
      code: "INVALID_RESULT",
      retryable: false,
      returnedResult: { score: 1 },
    } satisfies Partial<CodeEvalDispatcherError>);
  });
});
