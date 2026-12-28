import { managedEvaluatorTemplateService } from "@/src/features/evals/v2/fns/templateGallery/managedEvaluatorTemplateService";

describe("managedEvaluatorTemplateService", () => {
  it("owns template lookup and filtering", () => {
    const exactMatch = managedEvaluatorTemplateService.get("exact-match");
    const codeTemplates = managedEvaluatorTemplateService.list({
      search: "exact",
      type: "CODE",
    });
    const recommendedTemplates = managedEvaluatorTemplateService.list({
      category: "recommended",
    });

    expect(exactMatch?.name).toBe("Check if Output Is an Exact Match");
    expect(codeTemplates.templates.map(({ key }) => key)).toEqual([
      "exact-match",
    ]);
    expect(recommendedTemplates.templates.map(({ key }) => key)).toEqual([
      "conversation-signals",
      "quality-criterion",
      "topic-classifier",
      "topic-decision-model",
    ]);
    expect(codeTemplates.categories.length).toBeGreaterThan(0);

    const defaultCodeKeys = managedEvaluatorTemplateService
      .list({ type: "CODE" })
      .templates.map(({ key }) => key);
    expect(defaultCodeKeys).not.toContain("required-tools");
    expect(defaultCodeKeys).not.toContain("tool-call-order");

    const traceCodeKeys = managedEvaluatorTemplateService
      .list({ type: "CODE", includeTraceOnly: true })
      .templates.map(({ key }) => key);
    expect(traceCodeKeys).toContain("required-tools");
    expect(traceCodeKeys).toContain("tool-call-order");

    expect(
      managedEvaluatorTemplateService.get("required-tools"),
    ).toBeUndefined();
    expect(
      managedEvaluatorTemplateService.get("required-tools", {
        includeTraceOnly: true,
      })?.key,
    ).toBe("required-tools");
  });
});
