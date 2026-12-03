import {
  TopicsTargetObject,
  TRACE_TRANSCRIPT_EVAL_COLUMN,
} from "@langfuse/shared";

import { MANAGED_TEMPLATES_CATALOG } from "@/src/features/evals/v2/constants/managedTemplatesCatalog";
import { managedTemplateToEvaluatorSetupDraft } from "@/src/features/evals/v2/fns/templateGallery/managedTemplateToEvaluatorSetupDraft";

describe("managedTemplateToEvaluatorSetupDraft", () => {
  it("prefills an LLM evaluator without persisting a model choice", () => {
    const template = MANAGED_TEMPLATES_CATALOG.templates.find(
      ({ key }) => key === "answer-relevance",
    );
    expect(template).toBeDefined();

    expect(managedTemplateToEvaluatorSetupDraft(template!)).toMatchObject({
      name: "Check Answer Relevance",
      definition: {
        type: "LLM_AS_JUDGE",
        provider: null,
        model: null,
        vars: ["user_input", "assistant_output"],
        variableMapping: [
          { templateVariable: "user_input", selectedColumnId: "input" },
          { templateVariable: "assistant_output", selectedColumnId: "output" },
        ],
      },
    });
  });

  it("prefills every code evaluator template with both TypeScript and Python drafts", () => {
    const codeTemplates = MANAGED_TEMPLATES_CATALOG.templates.filter(
      (template) => template.evaluator.type === "CODE",
    );
    expect(codeTemplates.map(({ key }) => key)).toEqual([
      "all-caps",
      "exact-match",
      "keyword-match",
      "required-tools",
      "tool-call-order",
    ]);

    for (const template of codeTemplates) {
      const draft = managedTemplateToEvaluatorSetupDraft(template, {
        traceEvalsAvailable: template.target === "trace",
      });
      expect(draft.definition.type, template.key).toBe("CODE");
      expect(draft.sourceCodeDrafts?.TYPESCRIPT, template.key).toContain(
        "function evaluate(",
      );
      expect(draft.sourceCodeDrafts?.PYTHON, template.key).toContain(
        "def evaluate(",
      );
    }
  });

  it("defaults only trace-target templates to traces when trace evals are available", () => {
    const traceTargetKeys = MANAGED_TEMPLATES_CATALOG.templates
      .filter(
        (template) =>
          managedTemplateToEvaluatorSetupDraft(template, {
            traceEvalsAvailable: true,
          }).targetObject === TopicsTargetObject,
      )
      .map(({ key }) => key);

    expect(traceTargetKeys).toEqual([
      "out-of-scope-request",
      "groundedness",
      "agent-execution-quality",
      "required-tools",
      "tool-call-order",
    ]);

    const template = MANAGED_TEMPLATES_CATALOG.templates.find(
      ({ key }) => key === "agent-execution-quality",
    );
    expect(template).toBeDefined();

    expect(
      managedTemplateToEvaluatorSetupDraft(template!, {
        traceEvalsAvailable: true,
      }),
    ).toMatchObject({
      targetObject: TopicsTargetObject,
      definition: {
        type: "DECISION_MODEL",
        variableMapping: [
          {
            templateVariable: "input",
            selectedColumnId: TRACE_TRANSCRIPT_EVAL_COLUMN,
            jsonSelector: null,
          },
        ],
      },
    });

    const withoutTrace = managedTemplateToEvaluatorSetupDraft(template!, {
      traceEvalsAvailable: false,
    });
    expect(withoutTrace.targetObject).toBeUndefined();
    expect(withoutTrace).toMatchObject({
      definition: {
        type: "DECISION_MODEL",
        variableMapping: [
          {
            templateVariable: "input",
            selectedColumnId: "input",
            jsonSelector: null,
          },
        ],
      },
    });
  });
});
