import { countGraphemes } from "@/src/fns/countGraphemes.pure";

export function estimateChartLabelWidth(label: string, characterWidth: number) {
  return countGraphemes(label) * characterWidth;
}
