import { z } from "zod";

import type { AsyncAutocompleteOption } from "@/src/components/AsyncAutocompleteInput/AsyncAutocompleteInput";

/** Form-side (zod v3, for react-hook-form `zodResolver`) "Applies to" target-selection schema. */
export function createGatewayTargetsFormSchema(params: {
  emptyMessage: string;
  maxTargets: number;
}) {
  return z
    .array(z.custom<AsyncAutocompleteOption>())
    .min(1, params.emptyMessage)
    .max(params.maxTargets, `Select at most ${params.maxTargets} targets`);
}
