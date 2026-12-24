import { createGatewayOrgTableStoreRegistry } from "@/src/features/ai-gateway/stores/createGatewayOrgTableStoreRegistry";

const PAGE_SIZE = 20;

/** Search and pagination state for an organization's remote MCP servers table. */
export const getGatewayMcpServersTableStore =
  createGatewayOrgTableStoreRegistry(PAGE_SIZE);

/** Search and pagination state for an organization's virtual MCP servers table. */
export const getGatewayMcpVirtualServersTableStore =
  createGatewayOrgTableStoreRegistry(PAGE_SIZE);
