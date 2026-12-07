import { type KeyboardEvent, type RefObject, useId, useRef } from "react";
import { ArrowUpRight, Check, Plus } from "@langfuse/icons";

import { DropdownIndicator } from "@/src/components/design-system/DropdownIndicator/DropdownIndicator";
import { PopoverController } from "@/src/components/ui/popover";
import { selectTriggerButtonClassName } from "@/src/components/ui/select";
import { FieldHeader } from "@/src/features/ai-gateway/components/GatewaySetupPage/components/ProviderDialogController/components/FieldHeader";
import { providerIcons } from "@/src/features/ai-gateway/constants/providerIcons";
import { providerLabels } from "@/src/features/ai-gateway/constants/providerLabels";
import { buildGatewayFeatureRequestUrl } from "@/src/features/ai-gateway/fns/buildGatewayFeatureRequestUrl";
import type { GatewayProvider } from "@/src/features/ai-gateway/types/gatewayProvider";
import { cn } from "@/src/utils/tailwind";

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
  const listId = useId();
  const selectedOptionRef = useRef<HTMLButtonElement | null>(null);
  const SelectedIcon = providerIcons[value];

  const handleOpenAutoFocus = (event: Event) => {
    if (!selectedOptionRef.current) return;
    event.preventDefault();
    selectedOptionRef.current.focus();
  };

  return (
    <div>
      <FieldHeader
        htmlFor="gateway-provider"
        label="Provider"
        description="Where gateway requests for this connection are sent."
      />
      <PopoverController
        align="start"
        contentClassName="flex w-(--radix-popover-trigger-width) flex-col overflow-hidden p-0"
        disabled={false}
        modal={false}
        onOpenAutoFocus={handleOpenAutoFocus}
        renderContent={({ closePopover }) => {
          const handleSelect = (provider: GatewayProvider) => {
            if (provider !== value) onChange(provider);
            closePopover();
          };
          const handleRequestClick = () => {
            window.setTimeout(closePopover, 0);
          };

          return (
            <ProviderOptionsList
              listId={listId}
              providers={providers}
              value={value}
              selectedOptionRef={selectedOptionRef}
              onSelect={handleSelect}
              onRequestClick={handleRequestClick}
            />
          );
        }}
      >
        {({ isOpen, Trigger }) => (
          <Trigger asChild>
            <button
              id="gateway-provider"
              type="button"
              role="combobox"
              aria-expanded={isOpen}
              aria-controls={listId}
              aria-haspopup="listbox"
              className={selectTriggerButtonClassName}
            >
              <span className="flex min-w-0 items-center gap-2">
                <span className="bg-background flex size-6 shrink-0 items-center justify-center rounded-md border">
                  <SelectedIcon aria-hidden size="sm" />
                </span>
                <span className="truncate" title={providerLabels[value]}>
                  {providerLabels[value]}
                </span>
              </span>
              <DropdownIndicator />
            </button>
          </Trigger>
        )}
      </PopoverController>
    </div>
  );
}

type ProviderOptionsListProps = {
  listId: string;
  providers: GatewayProvider[];
  value: GatewayProvider;
  selectedOptionRef: RefObject<HTMLButtonElement | null>;
  onSelect: (provider: GatewayProvider) => void;
  onRequestClick: () => void;
};

function ProviderOptionsList({
  listId,
  providers,
  value,
  selectedOptionRef,
  onSelect,
  onRequestClick,
}: ProviderOptionsListProps) {
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (
      event.key !== "ArrowDown" &&
      event.key !== "ArrowUp" &&
      event.key !== "Home" &&
      event.key !== "End"
    ) {
      return;
    }
    const items = Array.from(
      event.currentTarget.querySelectorAll<HTMLElement>(
        '[role="option"], a[href]',
      ),
    );
    if (items.length === 0) return;

    event.preventDefault();
    if (event.key === "Home") {
      items[0]?.focus();
      return;
    }
    if (event.key === "End") {
      items[items.length - 1]?.focus();
      return;
    }
    const currentIndex = items.indexOf(document.activeElement as HTMLElement);
    const delta = event.key === "ArrowDown" ? 1 : -1;
    const nextIndex =
      currentIndex === -1
        ? 0
        : (currentIndex + delta + items.length) % items.length;
    items[nextIndex]?.focus();
  };

  return (
    <div onKeyDown={handleKeyDown} className="flex min-h-0 flex-1 flex-col">
      <div
        id={listId}
        role="listbox"
        aria-label="Provider"
        className="min-h-0 flex-1 overflow-y-auto p-1"
      >
        {providers.map((provider) => {
          const ProviderIcon = providerIcons[provider];
          const isSelected = provider === value;
          const handleSelect = () => onSelect(provider);

          return (
            <button
              key={provider}
              ref={isSelected ? selectedOptionRef : undefined}
              type="button"
              role="option"
              aria-selected={isSelected}
              onClick={handleSelect}
              className={cn(
                "hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground flex w-full cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm outline-hidden select-none",
                isSelected && "bg-accent/50",
              )}
            >
              <span className="bg-background flex size-6 shrink-0 items-center justify-center rounded-md border">
                <ProviderIcon aria-hidden size="sm" />
              </span>
              <span
                className="min-w-0 flex-1 truncate"
                title={providerLabels[provider]}
              >
                {providerLabels[provider]}
              </span>
              {isSelected ? <Check size="base" aria-hidden /> : null}
            </button>
          );
        })}
      </div>
      <div className="shrink-0 border-t p-1">
        <a
          href={REQUEST_PROVIDER_URL}
          target="_blank"
          rel="noopener noreferrer"
          onClick={onRequestClick}
          className="text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-hidden transition-colors"
        >
          <span className="flex size-6 shrink-0 items-center justify-center">
            <Plus size="sm" aria-hidden />
          </span>
          <span className="flex-1">Request a provider</span>
          <ArrowUpRight size="sm" aria-hidden />
        </a>
      </div>
    </div>
  );
}
