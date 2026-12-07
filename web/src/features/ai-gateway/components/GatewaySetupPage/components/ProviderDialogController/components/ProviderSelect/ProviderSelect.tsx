import { ArrowUpRight, Plus } from "@langfuse/icons";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/src/components/ui/select";
import { FieldHeader } from "@/src/features/ai-gateway/components/GatewaySetupPage/components/ProviderDialogController/components/FieldHeader";
import { providerIcons } from "@/src/features/ai-gateway/constants/providerIcons";
import { providerLabels } from "@/src/features/ai-gateway/constants/providerLabels";
import { buildGatewayFeatureRequestUrl } from "@/src/features/ai-gateway/fns/buildGatewayFeatureRequestUrl";
import type { GatewayProvider } from "@/src/features/ai-gateway/types/gatewayProvider";

const REQUEST_PROVIDER_VALUE = "__request_provider__";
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
  const handleValueChange = (next: string) => {
    if (next === REQUEST_PROVIDER_VALUE) {
      window.open(REQUEST_PROVIDER_URL, "_blank", "noopener,noreferrer");
      return;
    }
    const provider = providers.find((candidate) => candidate === next);
    if (provider) onChange(provider);
  };

  return (
    <div>
      <FieldHeader
        htmlFor="gateway-provider"
        label="Provider"
        description="Where gateway requests for this connection are sent."
      />
      <Select value={value} onValueChange={handleValueChange}>
        <SelectTrigger id="gateway-provider">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {providers.map((provider) => {
            const ProviderIcon = providerIcons[provider];
            return (
              <SelectItem key={provider} value={provider}>
                <span className="flex items-center gap-2">
                  <span className="bg-background flex size-6 shrink-0 items-center justify-center rounded-md border">
                    <ProviderIcon aria-hidden size="sm" />
                  </span>
                  {providerLabels[provider]}
                </span>
              </SelectItem>
            );
          })}
          <div className="bg-popover sticky -bottom-1 -mx-1 mt-1 border-t p-1">
            <SelectItem
              value={REQUEST_PROVIDER_VALUE}
              className="text-muted-foreground focus:text-foreground [&>span:last-child]:w-full"
            >
              <span className="flex w-full items-center gap-2">
                <span className="flex size-6 shrink-0 items-center justify-center">
                  <Plus size="sm" aria-hidden />
                </span>
                <span className="flex-1">Request a provider</span>
                <ArrowUpRight size="sm" aria-hidden />
              </span>
            </SelectItem>
          </div>
        </SelectContent>
      </Select>
    </div>
  );
}
