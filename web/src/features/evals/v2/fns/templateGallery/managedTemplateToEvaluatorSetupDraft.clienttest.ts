import { TRACE_TRANSCRIPT_EVAL_COLUMN } from "@langfuse/shared";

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

  it("prefills the Exact Match code evaluator with TypeScript and Python drafts", () => {
    const template = MANAGED_TEMPLATES_CATALOG.templates.find(
      ({ key }) => key === "exact-match",
    );
    expect(template).toBeDefined();

    const draft = managedTemplateToEvaluatorSetupDraft(template!);
    expect(draft).toMatchObject({
      name: "Check if Output Is an Exact Match",
      definition: {
        type: "CODE",
        sourceCodeLanguage: "TYPESCRIPT",
      },
    });
    expect(draft.sourceCodeDrafts?.TYPESCRIPT).toContain('name: "Exact match"');
    expect(draft.sourceCodeDrafts?.PYTHON).toContain('name="Exact match"');
  });

  it("maps agent-execution-quality to the entire threads column when trace evals are available", () => {
    const template = MANAGED_TEMPLATES_CATALOG.templates.find(
      ({ key }) => key === "agent-execution-quality",
    );
    expect(template).toBeDefined();

    expect(
      managedTemplateToEvaluatorSetupDraft(template!, {
        traceEvalsAvailable: true,
      }),
    ).toMatchObject({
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

    expect(
      managedTemplateToEvaluatorSetupDraft(template!, {
        traceEvalsAvailable: false,
      }),
    ).toMatchObject({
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
