/* eslint-disable @repo/export-rules */
import type { EvalTemplateType } from "@langfuse/shared";

import { MANAGED_TEMPLATES_CATALOG } from "@/src/features/evals/v2/constants/managedTemplatesCatalog";
import type { ManagedTemplate } from "@/src/features/evals/v2/types/templateGallery";

const isTraceOnlyCodeTemplate = (template: ManagedTemplate) =>
  template.evaluator.type === "CODE" && template.target === "trace";

export const managedEvaluatorTemplateService = {
  list({
    search,
    category,
    type,
    includeTraceOnly = false,
  }: {
    search?: string;
    category?: string;
    type?: EvalTemplateType;
    includeTraceOnly?: boolean;
  } = {}) {
    const query = search?.trim().toLowerCase();

    return {
      schemaVersion: MANAGED_TEMPLATES_CATALOG.schemaVersion,
      categories: MANAGED_TEMPLATES_CATALOG.categories,
      templates: MANAGED_TEMPLATES_CATALOG.templates.filter(
        (template) =>
          (includeTraceOnly || !isTraceOnlyCodeTemplate(template)) &&
          (!query ||
            template.name.toLowerCase().includes(query) ||
            template.description.toLowerCase().includes(query)) &&
          (!category || template.categories.includes(category)) &&
          (!type || template.evaluator.type === type),
      ),
    };
  },

  get(
    key: string,
    { includeTraceOnly = false }: { includeTraceOnly?: boolean } = {},
  ) {
    const template = MANAGED_TEMPLATES_CATALOG.templates.find(
      (candidate) => candidate.key === key,
    );
    if (!template || (!includeTraceOnly && isTraceOnlyCodeTemplate(template))) {
      return undefined;
    }
    return template;
  },
};
