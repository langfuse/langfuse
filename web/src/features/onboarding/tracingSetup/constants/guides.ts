const SITE = "https://langfuse.com";

export const INTEGRATIONS_HREF = `${SITE}/integrations`;
export const GET_STARTED_HREF = `${SITE}/docs/observability/get-started`;

/** What a click on a setting-up-by-hand link reports: every integration, or the get-started guide. */
export type GuideLink = "integrations" | "docs";
