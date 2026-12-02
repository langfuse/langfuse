import {
  EvalTargetObject,
  TopicsTargetObject,
  TRACE_TRANSCRIPT_EVAL_COLUMN,
} from "@langfuse/shared";
import { describe, expect, it, vi } from "vitest";

import { MANAGED_TEMPLATES_CATALOG } from "@/src/features/evals/v2/constants/managedTemplatesCatalog";
import {
  TRACE_TRANSCRIPT_DEFAULT_FIELD,
  variableFieldsForTarget,
} from "@/src/features/evals/v2/fns/rules/traceTranscriptAssignments";
import { managedTemplateToEvaluatorSetupDraft } from "@/src/features/evals/v2/fns/templateGallery/managedTemplateToEvaluatorSetupDraft";
import { createEvaluatorSetupStore } from "@/src/features/evals/v2/store/evaluatorSetupStore/evaluatorSetupStore";
import { getEvaluatorNameStep } from "@/src/features/evals/v2/components/Evaluators/EvaluatorSetupEditor/evaluatorSetupSteps";
import {
  applyEvaluatorSuggestion,
  getEvaluatorVersionDefinition,
  getInitialEvaluatorTargetObject,
  restoreEvaluatorVersion,
  shouldOfferRuleAttachment,
} from "./EvaluatorSetupPage";

describe("shouldOfferRuleAttachment", () => {
  it("does not offer rule attachment for a blocked evaluator", () => {
    expect(shouldOfferRuleAttachment({ blockedAt: new Date() })).toBe(false);
  });

  it("offers rule attachment for an active evaluator", () => {
    expect(shouldOfferRuleAttachment({ blockedAt: null })).toBe(true);
  });
});

describe("getEvaluatorNameStep", () => {
  it.each([
    ["CODE", 2],
    ["LLM_AS_JUDGE", 3],
    ["DECISION_MODEL", 3],
  ] as const)("%s evaluators use step %i", (type, step) => {
    expect(getEvaluatorNameStep(type)).toBe(step);
  });
});

describe("getEvaluatorVersionDefinition", () => {
  it("rebuilds an LLM definition from a saved version", () => {
    const outputDefinition = {
      version: 2 as const,
      dataType: "NUMERIC" as const,
      score: { description: "Answer quality", minValue: 0, maxValue: 1 },
      reasoning: { description: "Explain the score" },
    };

    expect(
      getEvaluatorVersionDefinition({
        id: "version-1",
        version: 1,
        createdAt: new Date(),
        createdByUser: null,
        type: "LLM_AS_JUDGE",
        promptMessages: [{ role: "user", content: "Judge {{output}}" }],
        provider: "openai",
        model: "gpt-4.1-mini",
        modelParams: { temperature: 0.2 },
        vars: ["output"],
        variableMapping: [
          {
            templateVariable: "output",
            selectedColumnId: "output",
            jsonSelector: null,
          },
        ],
        outputDefinition,
        sourceCode: null,
        sourceCodeLanguage: null,
      }),
    ).toMatchObject({
      type: "LLM_AS_JUDGE",
      promptMessages: [{ role: "user", content: "Judge {{output}}" }],
      provider: "openai",
      model: "gpt-4.1-mini",
      modelParams: { temperature: 0.2 },
      vars: ["output"],
      outputDefinition,
    });
  });
});

describe("restoreEvaluatorVersion", () => {
  it("clears stale test state after loading the saved definition", () => {
    const store = createEvaluatorSetupStore({
      initialEvaluator: null,
      mode: "create",
    });
    const resetTestState = vi.fn();

    restoreEvaluatorVersion({
      store,
      version: {
        id: "version-1",
        version: 1,
        createdAt: new Date(),
        createdByUser: null,
        type: "CODE",
        promptMessages: null,
        sourceCode: "return { score: 1 };",
        sourceCodeLanguage: "TYPESCRIPT",
        provider: null,
        model: null,
        modelParams: null,
        vars: [],
        variableMapping: null,
        outputDefinition: null,
      },
      resetTestState,
    });

    expect(store.getState()).toMatchObject({
      type: "CODE",
      sourceCode: "return { score: 1 };",
    });
    expect(resetTestState).toHaveBeenCalledOnce();
  });
});

describe("applyEvaluatorSuggestion", () => {
  it("reports when generation returns no suggestion", () => {
    const setSuggestion = vi.fn();

    expect(applyEvaluatorSuggestion(null, setSuggestion)).toBe(false);
    expect(setSuggestion).not.toHaveBeenCalled();
  });

  it("applies a generated suggestion", () => {
    const setSuggestion = vi.fn();

    expect(applyEvaluatorSuggestion("Quality judge", setSuggestion)).toBe(true);
    expect(setSuggestion).toHaveBeenCalledWith("Quality judge");
  });
});

describe("getInitialEvaluatorTargetObject", () => {
  const managedDraft = (key: string, traceEvalsAvailable = false) => {
    const template = MANAGED_TEMPLATES_CATALOG.templates.find(
      (candidate) => candidate.key === key,
    );
    expect(template).toBeDefined();
    return managedTemplateToEvaluatorSetupDraft(template!, {
      traceEvalsAvailable,
    });
  };

  it("defaults only explicit trace-target managed templates to traces when trace evals are available", () => {
    for (const key of [
      "agent-execution-quality",
      "groundedness",
      "out-of-scope-request",
      "out-of-scope-decision-model",
      "required-tools",
      "tool-call-order",
    ]) {
      const draft = managedDraft(key, true);
      const target = getInitialEvaluatorTargetObject({
        mode: "create",
        creationSource: { type: "managed", templateKey: key },
        initialDraft: draft,
        traceEvalsAvailable: true,
      });

      expect(target).toBe(TopicsTargetObject);
      const store = createEvaluatorSetupStore({
        initialEvaluator: draft,
        initialTargetObject: target,
        mode: "create",
      });
      expect(store.getState().targetObject).toBe(TopicsTargetObject);

      if (key === "agent-execution-quality") {
        expect(
          variableFieldsForTarget(
            TopicsTargetObject,
            store.getState().variableFields,
          ),
        ).toEqual({
          input: {
            selectedColumnId: TRACE_TRANSCRIPT_EVAL_COLUMN,
            jsonSelector: null,
          },
        });
      } else if (key === "out-of-scope-decision-model") {
        expect(
          variableFieldsForTarget(
            TopicsTargetObject,
            store.getState().variableFields,
          ),
        ).toEqual({
          input: TRACE_TRANSCRIPT_DEFAULT_FIELD,
        });
      }
    }
  });

  it("keeps observations for observation-scoped, scratch, and trace-disabled templates", () => {
    expect(
      getInitialEvaluatorTargetObject({
        mode: "create",
        creationSource: {
          type: "managed",
          templateKey: "agent-execution-quality",
        },
        initialDraft: managedDraft("agent-execution-quality"),
        traceEvalsAvailable: false,
      }),
    ).toBeUndefined();

    for (const key of [
      "chat-intent",
      "conversation-signals",
      "quality-criterion",
      "topic-decision-model",
      "pii-leakage",
      "correctness",
      "answer-relevance",
      "context-recall",
      "all-caps",
    ]) {
      expect(
        getInitialEvaluatorTargetObject({
          mode: "create",
          creationSource: { type: "managed", templateKey: key },
          initialDraft: managedDraft(key),
          traceEvalsAvailable: true,
        }),
      ).toBeUndefined();
    }

    expect(
      getInitialEvaluatorTargetObject({
        mode: "create",
        creationSource: { type: "scratch" },
        initialDraft: null,
        traceEvalsAvailable: true,
      }),
    ).toBeUndefined();

    expect(
      getInitialEvaluatorTargetObject({
        mode: "edit",
        initialTargetObject: EvalTargetObject.EVENT,
      }),
    ).toBe(EvalTargetObject.EVENT);
  });
});
