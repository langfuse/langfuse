import { z } from "zod/v4";

import {
  GATEWAY_MCP_AUTH_TYPES,
  GATEWAY_MCP_CAPABILITIES,
  GATEWAY_MCP_SERVER_NAME_MAX_LENGTH,
} from "@/src/features/ai-gateway/constants/gatewayMcpServers";
import { getGatewayMcpServerNameError } from "@/src/features/ai-gateway/fns/getGatewayMcpServerNameError";

export const GatewayMcpCapabilitySchema = z.enum(GATEWAY_MCP_CAPABILITIES);
export type GatewayMcpCapability = z.infer<typeof GatewayMcpCapabilitySchema>;

export const GatewayMcpAuthTypeSchema = z.enum(GATEWAY_MCP_AUTH_TYPES);
type GatewayMcpAuthType = z.infer<typeof GatewayMcpAuthTypeSchema>;

export const GatewayMcpServerStatusSchema = z.enum([
  "ENABLED",
  "DISABLED",
  "ERROR",
]);
export type GatewayMcpServerStatus = z.infer<
  typeof GatewayMcpServerStatusSchema
>;

export const GatewayMcpServerNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(GATEWAY_MCP_SERVER_NAME_MAX_LENGTH)
  .superRefine((name, ctx) => {
    const error = getGatewayMcpServerNameError(name);
    if (error) {
      ctx.addIssue({
        code: "custom",
        message: error,
      });
    }
  });

export const GatewayMcpServerUrlSchema = z.url().trim().max(2048);

export type GatewayMcpServerRow = {
  id: string;
  name: string;
  url: string;
  status: GatewayMcpServerStatus;
  authType: GatewayMcpAuthType;
  disabledCapabilities: GatewayMcpCapability[];
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
};
