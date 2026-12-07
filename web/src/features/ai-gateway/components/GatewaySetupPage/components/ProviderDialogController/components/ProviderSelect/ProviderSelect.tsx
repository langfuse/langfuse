import { useState } from "react";
import { ArrowUpRight, Plus } from "@langfuse/icons";

import { ControlledSelectInput } from "@/src/components/design-system/fields/ControlledSelectInput/ControlledSelectInput";
import { FieldHeader } from "@/src/features/ai-gateway/components/GatewaySetupPage/components/ProviderDialogController/components/FieldHeader";
import { providerColorIcons } from "@/src/features/ai-gateway/constants/providerColorIcons";
import { providerLabels } from "@/src/features/ai-gateway/constants/providerLabels";
import { buildGatewayFeatureRequestUrl } from "@/src/features/ai-gateway/fns/buildGatewayFeatureRequestUrl";
import type { GatewayProvider } from "@/src/features/ai-gateway/types/gatewayProvider";

const REQUEST_PROVIDER_FOOTER_LINK = {
  label: "Request a provider",
  href: buildGatewayFeatureRequestUrl("provider"),
  external: true,
  icon: Plus,
  trailingIcon: ArrowUpRight,
} as const;

export type ProviderSelectProps = {
  providers: GatewayProvider[];
  value: GatewayProvider;
  onChange: (provider: GatewayProvider) => void;
};

export function ProviderSelect({
  providers,
  value,
  onChange,
}: ProviderSelectProps) {
  const [open, setOpen] = useState(false);

  const options = providers.map((provider) => ({
    value: provider,
    label: providerLabels[provider],
    icon: providerColorIcons[provider],
  }));

  const selectedOption = {
    value,
    label: providerLabels[value],
    icon: providerColorIcons[value],
  };

  const handleValueChange = (option: { value: GatewayProvider }) => {
    if (option.value !== value) onChange(option.value);
  };

  return (
    <div>
      <FieldHeader
        htmlFor="gateway-provider"
        label="Provider"
        description="Where gateway requests for this connection are sent."
      />
      <ControlledSelectInput
        id="gateway-provider"
        value={selectedOption}
        options={options}
        onValueChange={handleValueChange}
        placeholder="Select a provider"
        search={false}
        openState={{ open, onOpenChange: setOpen }}
        footerLink={REQUEST_PROVIDER_FOOTER_LINK}
      />
    </div>
  );
}
