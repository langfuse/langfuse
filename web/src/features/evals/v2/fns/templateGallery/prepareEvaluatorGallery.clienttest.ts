import { prepareEvaluatorGallery } from "@/src/features/evals/v2/fns/templateGallery/prepareEvaluatorGallery";

const customTemplate = {
  id: "evaluator-1",
  name: "Project exact match",
  type: "CODE" as const,
  sourceCodeLanguage: "TYPESCRIPT" as const,
  updatedAt: new Date("2026-08-11T10:00:00.000Z"),
  version: 1,
  createdByUser: null,
};

describe("prepareEvaluatorGallery", () => {
  it("groups project and managed examples for navigation", () => {
    const gallery = prepareEvaluatorGallery({
      customTemplates: [customTemplate],
      customTemplateCount: 12,
      search: "",
    });

    expect(gallery.navigationItems.at(-1)).toMatchObject({
      key: "custom",
      count: 12,
    });
    expect(gallery.sections.at(-1)?.totalCount).toBe(12);
    expect(gallery.sections.map(({ key }) => key)).toEqual([
      "recommended",
      "conversation",
      "quality",
      "classifier",
      "retrieval",
      "safety",
      "coding-agents",
      "custom",
    ]);

    const recommendedSection = gallery.sections.find(
      ({ key }) => key === "recommended",
    );
    expect(
      recommendedSection?.templates.map((template) =>
        template.source === "managed" ? template.key : null,
      ),
    ).toEqual([
      "topic-decision-model",
      "conversation-signals",
      "agent-execution-quality",
      "out-of-scope-request",
      "quality-criterion",
    ]);
    const conversationSection = gallery.sections.find(
      ({ key }) => key === "conversation",
    );
    expect(
      conversationSection?.templates.map((template) =>
        template.source === "managed" ? template.key : null,
      ),
    ).toEqual([
      "chat-intent",
      "conversation-signals",
      "out-of-scope-request",
      "user-disagreement",
      "all-caps",
      "user-distress",
      "frustration-decision-model",
    ]);
    const qualitySection = gallery.sections.find(
      ({ key }) => key === "quality",
    );
    expect(
      qualitySection?.templates.map((template) =>
        template.source === "managed" ? template.key : null,
      ),
    ).toEqual([
      "correctness",
      "exact-match",
      "keyword-match",
      "answer-relevance",
      "quality-criterion",
      "agent-execution-quality",
    ]);

    const traceGallery = prepareEvaluatorGallery({
      customTemplates: [customTemplate],
      customTemplateCount: 12,
      search: "",
      traceEvalsAvailable: true,
    });
    const traceQualitySection = traceGallery.sections.find(
      ({ key }) => key === "quality",
    );
    expect(
      traceQualitySection?.templates.map((template) =>
        template.source === "managed" ? template.key : null,
      ),
    ).toEqual([
      "correctness",
      "exact-match",
      "keyword-match",
      "answer-relevance",
      "quality-criterion",
      "agent-execution-quality",
      "required-tools",
      "tool-call-order",
    ]);
  });

  it("searches custom and managed template descriptions", () => {
    const gallery = prepareEvaluatorGallery({
      customTemplates: [customTemplate],
      customTemplateCount: 0,
      hasCustomTemplates: true,
      search: "grounded",
    });

    expect(
      gallery.navigationItems.map(({ key, count }) => ({ key, count })),
    ).toEqual([
      { key: "recommended", count: 0 },
      { key: "conversation", count: 0 },
      { key: "quality", count: 0 },
      { key: "classifier", count: 0 },
      { key: "retrieval", count: 1 },
      { key: "safety", count: 0 },
      { key: "coding-agents", count: 0 },
      { key: "custom", count: 0 },
    ]);
    expect(
      gallery.sections.map(({ key, templates }) => ({
        key,
        templates: templates.map((template) =>
          template.source === "managed" ? template.key : template.id,
        ),
      })),
    ).toEqual([
      { key: "retrieval", templates: ["groundedness"] },
      { key: "custom", templates: [] },
    ]);
  });
});
