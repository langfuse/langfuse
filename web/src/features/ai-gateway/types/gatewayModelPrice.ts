import type { RouterOutputs } from "@/src/utils/api";

export type GatewayModelPriceFilter = "all" | "unpriced";

export type GatewayModelPrices = RouterOutputs["aiGateway"]["getModelPrices"];
