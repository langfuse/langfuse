import type { GatewayEnabledModel } from "@/src/features/ai-gateway/types/gatewayEnabledModel";

export type GatewayEnabledVirtualModel = {
  slug: string;
  fullSlug: string;
};

/**
 * The organization's enabled connections, their admin-enabled models, and any
 * configured virtual models (`router:<slug>`). A connection whose catalog
 * couldn't be loaded lists no models, though keys can still call them.
 */
export type GatewayEnabledModels = {
  models: GatewayEnabledModel[];
  connections: { name: string; isCatalogUnknown: boolean }[];
  virtualModels?: GatewayEnabledVirtualModel[];
};
