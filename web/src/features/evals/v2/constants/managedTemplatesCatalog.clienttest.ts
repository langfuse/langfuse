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
  class NotImplementedError extends Error {
    constructor(message = "Not implemented") {
      super(message);
      this.name = "NotImplementedError";
    }
  }

  it("contains valid, uniquely addressable templates", () => {
    const categoryKeys = new Set(
      MANAGED_TEMPLATES_CATALOG.categories.map(({ key }) => key),
    );
    const templateKeys = MANAGED_TEMPLATES_CATALOG.templates.map(
      ({ key }) => key,
    );

    expect(MANAGED_TEMPLATES_CATALOG.templates).toHaveLength(24);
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
      "NotImplementedError",
      `${javascript}\nreturn evaluate;`,
    ) as (NotImplementedErrorClass: typeof NotImplementedError) => (ctx: {
      observation: { input: unknown };
    }) => {
      scores: Array<{
        value: boolean;
        comment?: string;
        metadata?: { ratioThreshold?: number };
      }>;
    };

    const evaluate = createEvaluator(NotImplementedError);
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
    ).toThrow(new NotImplementedError("Not implemented to target traces"));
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
      "NotImplementedError",
      `${javascript}\nreturn evaluate;`,
    ) as (NotImplementedErrorClass: typeof NotImplementedError) => (ctx: {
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

    const evaluate = createEvaluator(NotImplementedError);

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
    ).toThrow(new NotImplementedError("Not implemented to target traces"));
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
      "NotImplementedError",
      `${javascript}\nreturn evaluate;`,
    ) as (NotImplementedErrorClass: typeof NotImplementedError) => (ctx: {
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

    const evaluate = createEvaluator(NotImplementedError);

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
    ).toThrow(new NotImplementedError("Not implemented to target traces"));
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

        for (const traceEvalsAvailable of [false, true]) {
          const result = await validateCodeEvalSourceWithLanguage({
            source,
            sourceCodeLanguage,
            traceEvalsAvailable,
          });

          expect(
            result.diagnostics,
            `${template.key}:${sourceCodeLanguage} (traceEvalsAvailable=${traceEvalsAvailable})`,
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
