import { GATEWAY_VIRTUAL_MODEL_NAMESPACE } from "@/src/features/ai-gateway/constants/gatewayVirtualModels";

export const GATEWAY_CONNECTION_NAME_MAX_LENGTH = 64;

export const GATEWAY_CONNECTION_NAME_ERRORS = {
  duplicate: "A provider connection with this name already exists.",
  required: "Enter a connection name.",
  tooLong: `Connection names can be at most ${GATEWAY_CONNECTION_NAME_MAX_LENGTH} characters.`,
  invalidCharacters:
    "Use only letters, numbers, hyphens, and underscores, starting with a letter or number.",
  reserved: "“ft” is reserved for OpenAI fine-tuned model IDs.",
  reservedVirtualModel: `“${GATEWAY_VIRTUAL_MODEL_NAMESPACE}” is reserved for virtual models.`,
} as const;
