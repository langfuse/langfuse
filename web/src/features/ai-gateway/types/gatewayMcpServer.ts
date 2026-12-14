import { z } from "zod/v4";

import {
  GATEWAY_MCP_AUTH_HEADER_NAME_MAX_LENGTH,
  GATEWAY_MCP_AUTH_HEADER_PREFIX_MAX_LENGTH,
  GATEWAY_MCP_AUTH_HEADER_VALUE_MAX_LENGTH,
  GATEWAY_MCP_AUTH_TYPES,
  GATEWAY_MCP_CAPABILITIES,
  GATEWAY_MCP_SERVER_NAME_MAX_LENGTH,
} from "@/src/features/ai-gateway/constants/gatewayMcpServers";
import { getGatewayMcpAuthHeaderNameError } from "@/src/features/ai-gateway/fns/gatewayMcpAuth/getGatewayMcpAuthHeaderNameError";
import { getGatewayMcpAuthHeaderPrefixError } from "@/src/features/ai-gateway/fns/gatewayMcpAuth/getGatewayMcpAuthHeaderPrefixError";
import { getGatewayMcpAuthHeaderValueError } from "@/src/features/ai-gateway/fns/gatewayMcpAuth/getGatewayMcpAuthHeaderValueError";
import { getGatewayMcpServerNameError } from "@/src/features/ai-gateway/fns/getGatewayMcpServerNameError";

export const GatewayMcpCapabilitySchema = z.enum(GATEWAY_MCP_CAPABILITIES);
export type GatewayMcpCapability = z.infer<typeof GatewayMcpCapabilitySchema>;

export const GatewayMcpAuthTypeSchema = z.enum(GATEWAY_MCP_AUTH_TYPES);
export type GatewayMcpAuthType = z.infer<typeof GatewayMcpAuthTypeSchema>;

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

export const GatewayMcpAuthHeaderNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(GATEWAY_MCP_AUTH_HEADER_NAME_MAX_LENGTH)
  .superRefine((name, ctx) => {
    const error = getGatewayMcpAuthHeaderNameError(name);
    if (error) {
      ctx.addIssue({
        code: "custom",
        message: error,
      });
    }
  });

export const GatewayMcpAuthHeaderPrefixSchema = z
  .string()
  .trim()
  .max(GATEWAY_MCP_AUTH_HEADER_PREFIX_MAX_LENGTH)
  .superRefine((prefix, ctx) => {
    const error = getGatewayMcpAuthHeaderPrefixError(prefix);
    if (error) {
      ctx.addIssue({
        code: "custom",
        message: error,
      });
    }
  });

export const GatewayMcpAuthHeaderValueSchema = z
  .string()
  .trim()
  .min(1)
  .max(GATEWAY_MCP_AUTH_HEADER_VALUE_MAX_LENGTH)
  .superRefine((value, ctx) => {
    const error = getGatewayMcpAuthHeaderValueError(value);
    if (error) {
      ctx.addIssue({
        code: "custom",
        message: error,
      });
    }
  });

export type GatewayMcpServerRow = {
  id: string;
  name: string;
  url: string;
  authType: GatewayMcpAuthType;
  authHeaderName: string | null;
  authHeaderPrefix: string | null;
  hasSharedCredential: boolean;
  hasUserCredential: boolean;
  userCredentialDisplayKey: string | null;
  disabledCapabilities: GatewayMcpCapability[];
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
};

export type GatewayMcpUserCredentialRow = {
  id: string;
  userId: string;
  user: {
    id: string;
    name: string | null;
    email: string | null;
    image: string | null;
  };
  displaySecretKey: string | null;
  createdAt: Date;
  updatedAt: Date;
};
