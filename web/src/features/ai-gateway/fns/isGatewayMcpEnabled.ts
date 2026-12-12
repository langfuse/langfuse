import {
  type GatewayDeploymentEnvironment,
  isDevelopmentOrPreview,
} from "@/src/features/ai-gateway/fns/isDevelopmentOrPreview";

/**
 * MCP Gateway management and resolution are enabled only in local development,
 * PR previews, and staging; Cloud production and self-hosted stay off for now.
 */
export function isGatewayMcpEnabled(environment: GatewayDeploymentEnvironment) {
  return (
    isDevelopmentOrPreview(environment) ||
    environment.cloudRegion === "DEV" ||
    environment.cloudRegion === "STAGING"
  );
}
