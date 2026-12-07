import { useState } from "react";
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
  const [open, setOpen] = useState(false);

  const handleValueChange = (next: string) => {
    const provider = providers.find((candidate) => candidate === next);
    if (provider) onChange(provider);
  };

  const handleRequestClick = () => {
    setOpen(false);
  };

  return (
    <div>
      <FieldHeader
        htmlFor="gateway-provider"
        label="Provider"
        description="Where gateway requests for this connection are sent."
      />
      <Select
        open={open}
        onOpenChange={setOpen}
        value={value}
        onValueChange={handleValueChange}
      >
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
            <a
              href={REQUEST_PROVIDER_URL}
              target="_blank"
              rel="noopener noreferrer"
              onClick={handleRequestClick}
              className="text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground flex w-full items-center gap-2 rounded-sm py-1.5 pr-2 pl-8 text-sm outline-hidden transition-colors"
            >
              <span className="flex size-6 shrink-0 items-center justify-center">
                <Plus size="sm" aria-hidden />
              </span>
              <span className="flex-1">Request a provider</span>
              <ArrowUpRight size="sm" aria-hidden />
            </a>
          </div>
        </SelectContent>
      </Select>
    </div>
  );
}
