const SITE = "https://langfuse.com";

export const INTEGRATIONS_HREF = `${SITE}/integrations`;
export const GET_STARTED_HREF = `${SITE}/docs/observability/get-started`;
export const CODING_AGENTS_HREF = `${SITE}/integrations#developer-tools`;

/** What a click on a guide link reports: every integration, the get-started guide, or every coding agent. */
export type GuideLink = "integrations" | "docs" | "codingAgents";
