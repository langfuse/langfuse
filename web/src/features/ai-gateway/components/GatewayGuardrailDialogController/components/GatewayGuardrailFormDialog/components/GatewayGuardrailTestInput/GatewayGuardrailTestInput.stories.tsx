import { useState } from "react";

import preview from "@/.storybook/preview";
import { GatewayGuardrailTestInput } from "./GatewayGuardrailTestInput";

function InteractiveTestInput({
  initialValue,
  matches,
  truncated,
}: {
  initialValue: string;
  matches?: readonly { start: number; end: number }[];
  truncated?: boolean;
}) {
  const [value, setValue] = useState(initialValue);
  return (
    <div className="w-[520px]">
      <GatewayGuardrailTestInput
        value={value}
        onChange={setValue}
        matches={matches}
        truncated={truncated}
      />
    </div>
  );
}

const meta = preview.meta({
  component: InteractiveTestInput,
});

export const PiiMatches = meta.story({
  args: {
    initialValue:
      "My SSN is 123-45-6789, reach me at dana@example.com from 192.168.1.42.",
    matches: [
      { start: 10, end: 21 },
      { start: 35, end: 51 },
      { start: 57, end: 69 },
    ],
  },
});

export const SecretAndCustomPrefixMatch = meta.story({
  args: {
    initialValue:
      "AWS_ACCESS_KEY_ID=AKIAIOSFODNN7EXAMPLE ACME_KEY=acme_sk_1234567890abcdef",
    matches: [
      { start: 18, end: 38 },
      { start: 48, end: 72 },
    ],
  },
});

export const KeywordBlocklistMatch = meta.story({
  args: {
    initialValue: "This report is CONFIDENTIAL and Internal Only.",
    matches: [
      { start: 15, end: 27 },
      { start: 32, end: 45 },
    ],
  },
});
