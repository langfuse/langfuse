import { Split } from "@langfuse/icons";

import { SelectInput } from "@/src/components/design-system/fields/SelectInput/SelectInput";
import type { ConnectionSelectProps } from "@/src/features/ai-gateway/components/ConnectionSelect/ConnectionSelect";
import { GATEWAY_VIRTUAL_MODELS_FILTER_VALUE } from "@/src/features/ai-gateway/constants/gatewayVirtualModels";
import { providerIcons } from "@/src/features/ai-gateway/constants/providerIcons";

export type ConnectionFilterProps = Pick<
  ConnectionSelectProps,
  "connections" | "value" | "onChange"
> & {
  showVirtualModels?: boolean;
};

export function ConnectionFilter({
  connections,
  value,
  onChange,
  showVirtualModels = false,
}: ConnectionFilterProps) {
  const options = [
    ...(showVirtualModels
      ? [
          {
            value: GATEWAY_VIRTUAL_MODELS_FILTER_VALUE,
            label: "Virtual models",
            icon: Split,
          },
        ]
      : []),
    ...connections.map((connection) => ({
      value: connection.id,
      label: connection.name,
      icon: providerIcons[connection.provider],
    })),
  ];

  return (
    <div className="ph-no-capture w-56 max-w-full shrink-0">
      <SelectInput
        aria-label="Connection"
        placeholder="Select a connection"
        noCapture
        value={value}
        options={options}
        onValueChange={onChange}
      />
    </div>
  );
}
