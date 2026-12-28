import { ArrowUpRight } from "@langfuse/icons";

import { SelectInput } from "@/src/components/design-system/fields/SelectInput/SelectInput";
import { FieldHeader } from "@/src/features/ai-gateway/components/GatewaySetupPage/components/ProviderDialogController/components/FieldHeader";
import { providerColorIcons } from "@/src/features/ai-gateway/constants/providerColorIcons";
import { providerLabels } from "@/src/features/ai-gateway/constants/providerLabels";
import { buildGatewayFeatureRequestUrl } from "@/src/features/ai-gateway/fns/buildGatewayFeatureRequestUrl";
import type { GatewayProvider } from "@/src/features/ai-gateway/types/gatewayProvider";

const REQUEST_PROVIDER_URL = buildGatewayFeatureRequestUrl("provider");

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
  return (
    <div>
      <FieldHeader
        htmlFor="gateway-provider"
        label="Provider"
        description={
          <>
            Where gateway requests for this connection are sent.{" "}
            <a
              href={REQUEST_PROVIDER_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="text-foreground hover:text-foreground/80 focus-visible:ring-ring inline-flex items-center gap-0.5 rounded-sm whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-hidden"
            >
              <span className="underline underline-offset-2">
                Request a new provider
              </span>
              <ArrowUpRight size="sm" aria-hidden />
            </a>
          </>
        }
      />
      <SelectInput
        id="gateway-provider"
        value={value}
        options={providers.map((provider) => ({
          value: provider,
          label: providerLabels[provider],
          icon: providerColorIcons[provider],
        }))}
        onValueChange={onChange}
        placeholder="Select a provider"
      />
    </div>
  );
}
