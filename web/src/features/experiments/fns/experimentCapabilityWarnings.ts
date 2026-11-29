import { getCapabilityState } from "@/src/features/model-registry/capabilityState";
import {
  CAPABILITY_LABELS,
  type RegistryModelRow,
} from "@/src/features/model-registry/validation";

export type CapabilityWarning = {
  code: "vision" | "tools" | "jsonMode" | "contextWindow" | "datasetUnchecked";
  message: string;
};

// A common rule of thumb for English text. The warning says "about", because the real count
// depends on the model's tokenizer.
const CHARS_PER_TOKEN = 4;

/**
 * Non-blocking warnings for running an experiment on a registry model. A capability warning
 * means the registry says the model does not support it; a capability nobody filled in is
 * unknown and gets no warning. A model with no declared context window gets no length warning.
 */
export function experimentCapabilityWarnings(params: {
  model: Pick<
    RegistryModelRow,
    "displayName" | "capabilities" | "contextWindow"
  >;
  /**
   * Facts about the dataset's inputs. Undefined while they load. Null when they could not be read
   * (the check gave up or failed), which is not the same as the dataset having nothing to warn
   * about, so it is reported. For a dataset larger than the sample they describe its first
   * `scannedItems` items only.
   */
  datasetStats?: {
    maxInputChars: number;
    itemsWithMedia: number;
    scannedItems: number;
    sampled: boolean;
  } | null;
  promptHasTools: boolean;
  structuredOutputEnabled: boolean;
}): CapabilityWarning[] {
  const { model, datasetStats, promptHasTools, structuredOutputEnabled } =
    params;
  const warnings: CapabilityWarning[] = [];
  if (datasetStats === null) {
    warnings.push({
      code: "datasetUnchecked",
      message:
        "Langfuse could not check this dataset for images or long items, so warnings about them are not shown. That does not mean it has none.",
    });
  }
  // A sampled dataset is described by its first items, so the wording says so instead of
  // implying the whole dataset was read.
  const scope = datasetStats?.sampled
    ? `the first ${datasetStats.scannedItems.toLocaleString("en-US")} dataset items`
    : "the dataset";
  const notSupported = (key: keyof typeof CAPABILITY_LABELS) =>
    getCapabilityState(model.capabilities, key) === "unsupported";
  const markedUnsupported = (key: keyof typeof CAPABILITY_LABELS) =>
    `${model.displayName} is marked as not supporting ${CAPABILITY_LABELS[key].toLowerCase()} in the registry`;

  if (
    datasetStats &&
    datasetStats.itemsWithMedia > 0 &&
    notSupported("vision")
  ) {
    warnings.push({
      code: "vision",
      message: `${datasetStats.itemsWithMedia} ${datasetStats.itemsWithMedia === 1 ? "item" : "items"} in ${scope} ${datasetStats.itemsWithMedia === 1 ? "contains" : "contain"} images or media, but ${markedUnsupported("vision")}.`,
    });
  }
  if (promptHasTools && notSupported("tools")) {
    warnings.push({
      code: "tools",
      message: `The prompt defines tools, but ${markedUnsupported("tools")}.`,
    });
  }
  if (structuredOutputEnabled && notSupported("jsonMode")) {
    warnings.push({
      code: "jsonMode",
      message: `Structured output is on, but ${markedUnsupported("jsonMode")}.`,
    });
  }
  if (datasetStats && model.contextWindow) {
    const estimatedTokens = Math.ceil(
      datasetStats.maxInputChars / CHARS_PER_TOKEN,
    );
    if (estimatedTokens > model.contextWindow) {
      warnings.push({
        code: "contextWindow",
        message: `The longest item in ${scope} is about ${estimatedTokens.toLocaleString("en-US")} tokens, more than the ${model.contextWindow.toLocaleString("en-US")}-token context window of ${model.displayName}.`,
      });
    }
  }
  return warnings;
}
