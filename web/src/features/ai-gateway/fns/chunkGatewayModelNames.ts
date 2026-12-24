import { GATEWAY_MODEL_PRICES_BATCH_LIMIT } from "@/src/features/ai-gateway/constants/gatewayModelPrices";

/** Deduplicates, filters empty IDs, sorts, and chunks model names to the batch cap. */
export function chunkGatewayModelNames(models: readonly string[]): string[][] {
  const uniqueModels = [
    ...new Set(models.filter((model) => model.length > 0)),
  ].toSorted();
  const chunks: string[][] = [];
  for (
    let offset = 0;
    offset < uniqueModels.length;
    offset += GATEWAY_MODEL_PRICES_BATCH_LIMIT
  ) {
    chunks.push(
      uniqueModels.slice(offset, offset + GATEWAY_MODEL_PRICES_BATCH_LIMIT),
    );
  }
  return chunks;
}
