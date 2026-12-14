import { createGatewayOrgTableStoreRegistry } from "@/src/features/ai-gateway/stores/createGatewayOrgTableStoreRegistry";

const PAGE_SIZE = 20;

/** Search and pagination state for an organization's MCP servers table. */
export const getGatewayMcpServersTableStore =
  createGatewayOrgTableStoreRegistry(PAGE_SIZE);
