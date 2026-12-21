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

export const DefaultBlockLastTurn = meta.story({
  args: {
    action: "BLOCK",
    value: ["LAST_TURN"],
  },
});

export const RedactEntireInputAndMcp = meta.story({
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

export const McpToolCallsOnly = meta.story({
  args: {
    action: "BLOCK",
    value: ["TOOL_CALL_ARGUMENTS", "TOOL_CALL_RESULTS"],
  },
});

export const EmptyValidationError = meta.story({
  args: {
    action: "LOG",
    value: [],
    ariaInvalid: true,
  },
});

export const Disabled = meta.story({
  args: {
    action: "ENFORCE",
    value: ["LAST_TURN", "OUTPUT", "TOOL_CALL_ARGUMENTS"],
    disabled: true,
  },
});
