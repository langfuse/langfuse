import { createGatewayOrgTableStoreRegistry } from "@/src/features/ai-gateway/stores/createGatewayOrgTableStoreRegistry";

const PAGE_SIZE = 10;

/** Search, page, and row selection for an organization's guardrails table. */
export const getGatewayGuardrailsTableStore =
  createGatewayOrgTableStoreRegistry(PAGE_SIZE);
