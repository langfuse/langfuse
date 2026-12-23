import { useState } from "react";

import preview from "@/.storybook/preview";
import type { GatewayGuardrailTarget } from "@/src/features/ai-gateway/types/gatewayGuardrail";
import {
  GatewayGuardrailRunsOnField,
  type GatewayGuardrailRunsOnFieldProps,
} from "./GatewayGuardrailRunsOnField";

function StatefulRunsOnField({
  value: initialValue,
  ...props
}: Omit<GatewayGuardrailRunsOnFieldProps, "onChange">) {
  const [value, setValue] = useState<GatewayGuardrailTarget[]>([
    ...initialValue,
  ]);
  return (
    <div className="max-w-md">
      <GatewayGuardrailRunsOnField
        {...props}
        value={value}
        onChange={setValue}
      />
    </div>
  );
}

const meta = preview.meta({
  component: StatefulRunsOnField,
});

export const BlockMode = meta.story({
  args: {
    action: "BLOCK",
    value: ["LAST_TURN", "TOOL_CALL_ARGUMENTS"],
  },
});

export const RedactAllSurfaces = meta.story({
  args: {
    action: "REDACT",
    value: [
      "ENTIRE_INPUT",
      "OUTPUT",
      "TOOL_CALL_ARGUMENTS",
      "TOOL_CALL_RESULTS",
    ],
  },
});
