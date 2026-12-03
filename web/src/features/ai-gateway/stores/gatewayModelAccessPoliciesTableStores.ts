import { createGatewayOrgTableStoreRegistry } from "@/src/features/ai-gateway/stores/createGatewayOrgTableStoreRegistry";

const PAGE_SIZE = 20;

/** Search, page, and row selection for an organization's model access policies table. */
export const getGatewayModelAccessPoliciesTableStore =
  createGatewayOrgTableStoreRegistry(PAGE_SIZE);
