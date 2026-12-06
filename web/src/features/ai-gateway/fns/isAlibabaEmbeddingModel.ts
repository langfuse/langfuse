/** Recognizes Alibaba Cloud Model Studio embedding model IDs when no catalog format is present. */
export function isAlibabaEmbeddingModel(model: string) {
  return model.toLowerCase().includes("embedding");
}
