import { z } from "zod";
import { MAX_FACET_PROMPT_LENGTH } from "./facet-page/topic-facet-draft";

// Shared by the Topics UI router and the public API/MCP schemas.
/** Facet, live map and snapshot names. */
export const topicNameSchema = z.string().trim().min(1).max(100);
export const topicFacetDescriptionSchema = z.string().max(500);
export const topicFacetPromptSchema = z
  .string()
  .trim()
  .min(10)
  .max(MAX_FACET_PROMPT_LENGTH);
/** Longest snapshot window; longer windows risk an out-of-memory fit. */
export const TOPICS_SNAPSHOT_MAX_DAYS = 14;
