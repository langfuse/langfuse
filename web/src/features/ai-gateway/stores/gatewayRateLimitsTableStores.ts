import { createGatewayOrgTableStoreRegistry } from "@/src/features/ai-gateway/stores/createGatewayOrgTableStoreRegistry";

const PAGE_SIZE = 20;

/** Search, page, and row selection for an organization's rate limits table. */
export const getGatewayRateLimitsTableStore =
  createGatewayOrgTableStoreRegistry(PAGE_SIZE);
