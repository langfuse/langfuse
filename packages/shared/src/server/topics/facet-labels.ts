import { env } from "../../env";
import { topicFacetLabels } from "../../topics/facet-labels";

/** Facet labels are on for every project once they ship, and for experimental projects before. */
export const facetLabelsEnabled = (projectId: string) =>
  topicFacetLabels.enabled ||
  env.LANGFUSE_TOPICS_EXPERIMENTAL_PROJECT_IDS.includes(projectId);
