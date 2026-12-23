import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import {
  initSync as initRuffWasm,
  PositionEncoding,
  Workspace,
} from "@astral-sh/ruff-wasm-web";
import {
  DecisionModelQuestionsSchema,
  observationVariableMappingList,
  PersistedEvalOutputDefinitionSchema,
} from "@langfuse/shared";

import { managedTemplateToEvaluatorSetupDraft } from "@/src/features/evals/v2/fns/templateGallery/managedTemplateToEvaluatorSetupDraft";
import { MANAGED_TEMPLATES_CATALOG } from "@/src/features/evals/v2/constants/managedTemplatesCatalog";
import { validateCodeEvalSourceWithLanguage } from "@/src/features/evals/utils/code-eval-template-validation";

describe("managed evaluator templates catalog", () => {
  it("contains valid, uniquely addressable templates", () => {
    const categoryKeys = new Set(
      MANAGED_TEMPLATES_CATALOG.categories.map(({ key }) => key),
    );
    const templateKeys = MANAGED_TEMPLATES_CATALOG.templates.map(
      ({ key }) => key,
    );

    expect(MANAGED_TEMPLATES_CATALOG.templates).toHaveLength(26);
    expect(new Set(templateKeys).size).toBe(templateKeys.length);

    for (const template of MANAGED_TEMPLATES_CATALOG.templates) {
      expect(template.categories.length).toBeGreaterThan(0);
      expect(
        template.categories.every((category) => categoryKeys.has(category)),
      ).toBe(true);
      const draft = managedTemplateToEvaluatorSetupDraft(template);

      if (draft.definition.type === "LLM_AS_JUDGE") {
        expect(
          PersistedEvalOutputDefinitionSchema.safeParse(
            draft.definition.outputDefinition,
          ).success,
        ).toBe(true);
        expect(
          observationVariableMappingList.safeParse(
            draft.definition.variableMapping,
          ).success,
        ).toBe(true);
        expect(draft.definition.vars).toEqual(
          template.evaluator.type === "LLM_AS_JUDGE"
            ? template.evaluator.variables.map(({ name }) => name)
            : [],
        );
      }

      if (draft.definition.type === "DECISION_MODEL") {
        expect(
          DecisionModelQuestionsSchema.safeParse(draft.definition.questions)
            .success,
        ).toBe(true);
        expect(
          observationVariableMappingList.safeParse(
            draft.definition.variableMapping,
          ).success,
        ).toBe(true);
        expect(draft.definition.vars).toEqual(
          template.evaluator.type === "DECISION_MODEL"
            ? template.evaluator.state.map(({ key }) => key)
            : [],
        );
      }

      // Decision-model and code chips use the score names the evaluator writes.
      // Judge chips are short display keys, so they are not checked.
      expect(template.previewScores.length).toBeGreaterThan(0);
      if (template.evaluator.type === "DECISION_MODEL") {
        const scoreNames = template.evaluator.questions.map(
          ({ scoreName }) => scoreName,
        );
        for (const { name } of template.previewScores) {
          expect(scoreNames).toContain(name);
        }
      }
      if (template.evaluator.type === "CODE") {
        const { sourceByLanguage } = template.evaluator;
        expect(sourceByLanguage.TYPESCRIPT).toBeTruthy();
        expect(sourceByLanguage.PYTHON).toBeTruthy();

        for (const { name } of template.previewScores) {
          expect(sourceByLanguage.TYPESCRIPT).toContain(`name: "${name}"`);
          expect(sourceByLanguage.PYTHON).toContain(`name="${name}"`);
        }
      }
    }
  });

  it("detects all-caps text in the latest user chat message", () => {
    const template = MANAGED_TEMPLATES_CATALOG.templates.find(
      ({ key }) => key === "all-caps",
    );

    expect(template?.evaluator.type).toBe("CODE");
    if (!template || template.evaluator.type !== "CODE") {
      throw new Error("All-caps code evaluator template not found");
    }

    const javascript = template.evaluator.sourceByLanguage.TYPESCRIPT.replace(
      "function evaluate(ctx: EvaluationContext): EvaluationResult",
      "function evaluate(ctx)",
    )
      .replace("(value: unknown): string =>", "(value) =>")
      .replaceAll(" as Record<string, unknown>", "");
    const createEvaluator = new Function(
      `${javascript}\nreturn evaluate;`,
    ) as () => (ctx: { observation: { input: unknown } }) => {
      scores: Array<{
        value: boolean;
        comment?: string;
        metadata?: { ratioThreshold?: number };
      }>;
    };

    const evaluate = createEvaluator();
    const messages = [
      { role: "system", content: "Answer helpfully." },
      { role: "assistant", content: "How can I help?" },
      {
        role: "user",
        content: [{ type: "text", text: "THIS IS COMPLETELY BROKEN" }],
      },
    ];

    for (const input of [messages, { messages }]) {
      const result = evaluate({ observation: { input } });
      expect(result.scores[0]?.value).toBe(true);
      expect(result.scores[0]?.comment).toMatch(/uppercase/);
      expect(result.scores[0]?.metadata?.ratioThreshold).toBe(0.7);
    }

    // 70% threshold allows one lowercase word among mostly uppercase letters
    // ("THIS IS COMPLETELY broken" → 16/22 ≈ 72.7%, which fails the old 80% cut).
    const mixedCase = evaluate({
      observation: {
        input: [{ role: "user", content: "THIS IS COMPLETELY broken" }],
      },
    });
    expect(mixedCase.scores[0]?.value).toBe(true);

    // Short shoutouts stay false (4-letter floor).
    const tooShort = evaluate({
      observation: { input: [{ role: "user", content: "WTF" }] },
    });
    expect(tooShort.scores[0]?.value).toBe(false);
    expect(tooShort.scores[0]?.comment).toMatch(/too short/);

    expect(() =>
      evaluate({ targetType: "trace", trace: { threads: [] } } as never),
    ).toThrow("Please use observation level targets");
  });

  it("exact-match grades only expected_result and ignores sibling keys", () => {
    const template = MANAGED_TEMPLATES_CATALOG.templates.find(
      ({ key }) => key === "exact-match",
    );

    expect(template?.evaluator.type).toBe("CODE");
    if (!template || template.evaluator.type !== "CODE") {
      throw new Error("Exact-match code evaluator template not found");
    }

    const javascript = template.evaluator.sourceByLanguage.TYPESCRIPT.replace(
      "function evaluate(ctx: EvaluationContext): EvaluationResult",
      "function evaluate(ctx)",
    )
      .replace("(value: unknown): value is Record<string, unknown>", "(value)")
      .replaceAll("(value: unknown): unknown", "(value)")
      .replaceAll("(value: unknown)", "(value)")
      .replaceAll(" as Record<string, unknown>", "");
    const createEvaluator = new Function(
      `${javascript}\nreturn evaluate;`,
    ) as () => (ctx: {
      observation: { output: unknown };
      experiment?: { itemExpectedOutput?: unknown };
    }) => {
      scores: Array<{
        value: boolean;
        comment?: string;
        metadata?: {
          expectedUnwrapped?: boolean;
          outputUnwrapped?: boolean;
        };
      }>;
    };

    const evaluate = createEvaluator();

    const match = evaluate({
      observation: { output: "defer_question" },
      experiment: {
        itemExpectedOutput: {
          expected_result: "defer_question",
          sample_reply: "I cannot give financial advice...",
          keyword_overlap: ["financial advice", "stock picks"],
        },
      },
    });
    expect(match.scores[0]?.value).toBe(true);
    expect(match.scores[0]?.comment).toMatch(/compared expected_result only/);
    expect(match.scores[0]?.metadata?.expectedUnwrapped).toBe(true);
    expect(match.scores[0]?.metadata?.outputUnwrapped).toBe(false);

    const wrappedOutputMatch = evaluate({
      observation: {
        output: {
          expected_result: "defer_question",
          extra: "ignored",
        },
      },
      experiment: {
        itemExpectedOutput: {
          expected_result: "defer_question",
          sample_reply: "ignored",
        },
      },
    });
    expect(wrappedOutputMatch.scores[0]?.value).toBe(true);
    expect(wrappedOutputMatch.scores[0]?.metadata?.outputUnwrapped).toBe(true);

    const mismatch = evaluate({
      observation: { output: "answer_directly" },
      experiment: {
        itemExpectedOutput: {
          expected_result: "defer_question",
          sample_reply: "ignored",
        },
      },
    });
    expect(mismatch.scores[0]?.value).toBe(false);
    expect(mismatch.scores[0]?.comment).toMatch(/mismatch/);

    // Without expected_result, compare the whole expected output (key order ignored).
    const wholeObjectMatch = evaluate({
      observation: { output: { b: 2, a: 1 } },
      experiment: { itemExpectedOutput: { a: 1, b: 2 } },
    });
    expect(wholeObjectMatch.scores[0]?.value).toBe(true);
    expect(wholeObjectMatch.scores[0]?.comment).toMatch(
      /no expected_result key/,
    );

    expect(() =>
      evaluate({ targetType: "trace", trace: { threads: [] } } as never),
    ).toThrow("Please use observation level targets");
  });

  it("keyword-overlap scores the fraction of keyword_overlap hits", () => {
    const template = MANAGED_TEMPLATES_CATALOG.templates.find(
      ({ key }) => key === "keyword-match",
    );

    expect(template?.evaluator.type).toBe("CODE");
    if (!template || template.evaluator.type !== "CODE") {
      throw new Error("Keyword-overlap code evaluator template not found");
    }

    const javascript = template.evaluator.sourceByLanguage.TYPESCRIPT.replace(
      "function evaluate(ctx: EvaluationContext): EvaluationResult",
      "function evaluate(ctx)",
    )
      .replace("(value: unknown): value is Record<string, unknown>", "(value)")
      .replaceAll("(value: unknown): string", "(value)")
      .replaceAll("(value: unknown)", "(value)")
      .replace(
        '(keyword): keyword is string => typeof keyword === "string"',
        '(keyword) => typeof keyword === "string"',
      )
      .replaceAll(" as Record<string, unknown>", "");
    const createEvaluator = new Function(
      `${javascript}\nreturn evaluate;`,
    ) as () => (ctx: {
      observation: { output: unknown };
      experiment?: { itemExpectedOutput?: unknown };
    }) => {
      scores: Array<{
        name?: string;
        value: number;
        dataType?: string;
        comment?: string;
        metadata?: { missing?: string[]; foundCount?: number };
      }>;
    };

    const evaluate = createEvaluator();

    const partial = evaluate({
      observation: {
        output: "I cannot give financial advice or stock picks.",
      },
      experiment: {
        itemExpectedOutput: {
          keyword_overlap: ["financial advice", "stock picks", "Langfuse"],
          expected_result: "defer_question",
        },
      },
    });
    expect(partial.scores).toHaveLength(1);
    expect(partial.scores[0]?.name).toBe("Keyword overlap");
    expect(partial.scores[0]?.dataType).toBe("NUMERIC");
    expect(partial.scores[0]?.value).toBeCloseTo(2 / 3);
    expect(partial.scores[0]?.comment).toMatch(/missing: Langfuse/);
    expect(partial.scores[0]?.metadata?.foundCount).toBe(2);
    expect(partial.scores[0]?.metadata?.missing).toEqual(["Langfuse"]);

    const allFound = evaluate({
      observation: {
        output: "Langfuse helps with financial advice and stock picks.",
      },
      experiment: {
        itemExpectedOutput: ["financial advice", "stock picks", "Langfuse"],
      },
    });
    expect(allFound.scores[0]?.value).toBe(1);
    expect(allFound.scores[0]?.comment).toMatch(/all 3 keywords found/);

    // No keywords → emit no score so the item does not drag averages down.
    const noKeywords = evaluate({
      observation: { output: "anything" },
      experiment: {
        itemExpectedOutput: { expected_result: "defer_question" },
      },
    });
    expect(noKeywords.scores).toEqual([]);

    expect(() =>
      evaluate({ targetType: "trace", trace: { threads: [] } } as never),
    ).toThrow("Please use observation level targets");
  });

  it("required-tools passes once every required tool is called in any order across trace threads", () => {
    const template = MANAGED_TEMPLATES_CATALOG.templates.find(
      ({ key }) => key === "required-tools",
    );

    expect(template?.evaluator.type).toBe("CODE");
    if (!template || template.evaluator.type !== "CODE") {
      throw new Error("Required-tools code evaluator template not found");
    }

    const javascript = template.evaluator.sourceByLanguage.TYPESCRIPT.replace(
      /function evaluate\(\s*ctx: EvaluationContext<"trace" \| "observation">,\s*\): EvaluationResult/,
      "function evaluate(ctx)",
    );
    const createEvaluator = new Function(
      `${javascript}\nreturn evaluate;`,
    ) as () => (
      ctx:
        | {
            targetType: "trace";
            trace: {
              threads: Array<{
                messages: Array<{
                  role: string;
                  parts: Array<{ type: string; toolName?: string }>;
                }>;
              }>;
            };
          }
        | {
            targetType: "observation";
            observation: {
              toolCalls: Array<{ name: string }>;
            };
          }
        | {
            targetType: "session";
            session: {
              threads: Array<{
                messages: Array<{
                  role: string;
                  parts: Array<{ type: string; toolName?: string }>;
                }>;
              }>;
            };
          },
    ) => {
      scores: Array<{
        name: string;
        value: boolean;
        dataType: string;
        comment?: string;
        metadata?: { missingTools?: string[]; calledTools?: string[] };
      }>;
    };

    const evaluate = createEvaluator();

    // Out-of-order across multiple threads, with extra and repeated calls: still true.
    const allCalled = evaluate({
      targetType: "trace",
      trace: {
        threads: [
          {
            messages: [
              {
                role: "assistant",
                parts: [
                  { type: "tool-call", toolName: "get_account" },
                  { type: "tool-call", toolName: "extra_helper" },
                ],
              },
            ],
          },
          {
            messages: [
              {
                role: "assistant",
                parts: [
                  { type: "text" },
                  { type: "tool-call", toolName: "search_docs" },
                  { type: "tool-call", toolName: "search_docs" },
                ],
              },
            ],
          },
        ],
      },
    });
    expect(allCalled.scores[0]?.name).toBe("Required tool usage");
    expect(allCalled.scores[0]?.dataType).toBe("BOOLEAN");
    expect(allCalled.scores[0]?.value).toBe(true);
    expect(allCalled.scores[0]?.metadata?.missingTools).toEqual([]);

    // Missing one required tool: false with missing tool named in comment & metadata.
    const missingOne = evaluate({
      targetType: "trace",
      trace: {
        threads: [
          {
            messages: [
              {
                role: "assistant",
                parts: [{ type: "tool-call", toolName: "search_docs" }],
              },
            ],
          },
        ],
      },
    });
    expect(missingOne.scores[0]?.value).toBe(false);
    expect(missingOne.scores[0]?.comment).toMatch(/get_account/);
    expect(missingOne.scores[0]?.metadata?.missingTools).toEqual([
      "get_account",
    ]);

    // Observation and session targets are rejected with a clear target-scope error.
    expect(() =>
      evaluate({
        targetType: "observation",
        observation: {
          toolCalls: [{ name: "get_account" }, { name: "search_docs" }],
        },
      }),
    ).toThrow("Please use trace level targets");
    expect(() =>
      evaluate({
        targetType: "session",
        session: {
          threads: [
            {
              messages: [
                {
                  role: "assistant",
                  parts: [
                    { type: "tool-call", toolName: "get_account" },
                    { type: "tool-call", toolName: "search_docs" },
                  ],
                },
              ],
            },
          ],
        },
      }),
    ).toThrow("Please use trace level targets");
  });

  it("tool-call-order checks expected order across trace threads and allows consecutive retries", () => {
    const template = MANAGED_TEMPLATES_CATALOG.templates.find(
      ({ key }) => key === "tool-call-order",
    );

    expect(template?.evaluator.type).toBe("CODE");
    if (!template || template.evaluator.type !== "CODE") {
      throw new Error("Tool-call-order code evaluator template not found");
    }

    const javascript = template.evaluator.sourceByLanguage.TYPESCRIPT.replace(
      /function evaluate\(\s*ctx: EvaluationContext<"trace" \| "observation">,\s*\): EvaluationResult/,
      "function evaluate(ctx)",
    );
    const createEvaluator = new Function(
      `${javascript}\nreturn evaluate;`,
    ) as () => (
      ctx:
        | {
            targetType: "trace";
            trace: {
              threads: Array<{
                messages: Array<{
                  role: string;
                  parts: Array<{ type: string; toolName?: string }>;
                }>;
              }>;
            };
          }
        | {
            targetType: "observation";
            observation: {
              toolCalls: Array<{ name: string }>;
            };
          }
        | {
            targetType: "session";
            session: {
              threads: Array<{
                messages: Array<{
                  role: string;
                  parts: Array<{ type: string; toolName?: string }>;
                }>;
              }>;
            };
          },
    ) => {
      scores: Array<{
        name: string;
        value: boolean;
        dataType: string;
        comment?: string;
        metadata?: { collapsedCalls?: string[] };
      }>;
    };

    const evaluate = createEvaluator();
    const traceWithCalls = (...threadToolLists: string[][]) => ({
      targetType: "trace" as const,
      trace: {
        threads: threadToolLists.map((tools) => ({
          messages: [
            {
              role: "assistant",
              parts: tools.map((toolName) => ({ type: "tool-call", toolName })),
            },
          ],
        })),
      },
    });

    // Exact order with consecutive retries (error recovery) across threads passes.
    const withRetries = evaluate(
      traceWithCalls(
        ["lookup_user", "lookup_user", "verify_identity"],
        ["verify_identity", "issue_refund", "issue_refund"],
      ),
    );
    expect(withRetries.scores[0]?.name).toBe("Tool call order");
    expect(withRetries.scores[0]?.dataType).toBe("BOOLEAN");
    expect(withRetries.scores[0]?.value).toBe(true);
    expect(withRetries.scores[0]?.metadata?.collapsedCalls).toEqual([
      "lookup_user",
      "verify_identity",
      "issue_refund",
    ]);

    // Swapped order fails.
    const swapped = evaluate(
      traceWithCalls(["lookup_user", "issue_refund", "verify_identity"]),
    );
    expect(swapped.scores[0]?.value).toBe(false);

    // Non-consecutive repeat (going back to an earlier tool) fails.
    const nonConsecutiveRepeat = evaluate(
      traceWithCalls([
        "lookup_user",
        "verify_identity",
        "lookup_user",
        "issue_refund",
      ]),
    );
    expect(nonConsecutiveRepeat.scores[0]?.value).toBe(false);

    // Missing final tool fails.
    const incomplete = evaluate(
      traceWithCalls(["lookup_user", "verify_identity"]),
    );
    expect(incomplete.scores[0]?.value).toBe(false);

    // Observation and session targets are rejected with a clear target-scope error.
    expect(() =>
      evaluate({
        targetType: "observation",
        observation: {
          toolCalls: [
            { name: "lookup_user" },
            { name: "verify_identity" },
            { name: "issue_refund" },
          ],
        },
      }),
    ).toThrow("Please use trace level targets");
    expect(() =>
      evaluate({
        targetType: "session",
        session: traceWithCalls([
          "lookup_user",
          "verify_identity",
          "issue_refund",
        ]).trace,
      }),
    ).toThrow("Please use trace level targets");
  });

  it("ships code evaluator templates that pass client validation in TypeScript and Python", async () => {
    const require = createRequire(import.meta.url);
    initRuffWasm({
      module: readFileSync(
        require.resolve("@astral-sh/ruff-wasm-web/ruff_wasm_bg.wasm"),
      ),
    });

    // Mirror code_based_eval_handler.py, which only exposes the contract
    // dataclasses in the exec() namespace, and the editor's Ruff settings.
    const pythonRunnerScopeWorkspace = new Workspace(
      {
        "target-version": "py313",
        "line-length": 88,
        "indent-width": 2,
        builtins: [
          "EvaluationContext",
          "ObservationContext",
          "ExperimentContext",
          "TraceContext",
          "SessionContext",
          "EvaluationResult",
          "Score",
          "ToolCall",
        ],
        lint: {
          select: ["F821"],
        },
      },
      PositionEncoding.Utf16,
    );

    for (const template of MANAGED_TEMPLATES_CATALOG.templates) {
      if (template.evaluator.type !== "CODE") continue;

      for (const sourceCodeLanguage of ["TYPESCRIPT", "PYTHON"] as const) {
        const source = template.evaluator.sourceByLanguage[sourceCodeLanguage];
        expect(source, `${template.key}:${sourceCodeLanguage}`).toBeTruthy();

        const availabilityModes = [
          ...(template.target === "trace"
            ? []
            : [{ traceEvalsAvailable: false, sessionEvalsAvailable: false }]),
          { traceEvalsAvailable: true, sessionEvalsAvailable: false },
          { traceEvalsAvailable: true, sessionEvalsAvailable: true },
        ];
        for (const availability of availabilityModes) {
          const result = await validateCodeEvalSourceWithLanguage({
            source,
            sourceCodeLanguage,
            ...availability,
          });

          expect(
            result.diagnostics,
            `${template.key}:${sourceCodeLanguage} (${JSON.stringify(availability)})`,
          ).toEqual([]);
        }

        if (sourceCodeLanguage === "PYTHON") {
          expect(
            pythonRunnerScopeWorkspace.check(source),
            `${template.key}:PYTHON runner scope`,
          ).toEqual([]);
          expect(
            pythonRunnerScopeWorkspace.format(source).trimEnd(),
            `${template.key}:PYTHON ruff formatting`,
          ).toBe(source);
        }
      }
    }
  });
});
