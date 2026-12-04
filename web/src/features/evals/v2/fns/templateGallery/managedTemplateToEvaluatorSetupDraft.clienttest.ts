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
    ]);

    for (const template of codeTemplates) {
      const draft = managedTemplateToEvaluatorSetupDraft(template);
      expect(draft.definition.type, template.key).toBe("CODE");
      expect(draft.sourceCodeDrafts?.TYPESCRIPT, template.key).toContain(
        "function evaluate(",
      );
      expect(draft.sourceCodeDrafts?.PYTHON, template.key).toContain(
        "def evaluate(",
      );
    }
  });
});
