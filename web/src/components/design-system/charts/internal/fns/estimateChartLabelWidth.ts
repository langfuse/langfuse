import { countGraphemes } from "@langfuse/shared";

export function estimateChartLabelWidth(label: string, characterWidth: number) {
  return countGraphemes(label) * characterWidth;
}
