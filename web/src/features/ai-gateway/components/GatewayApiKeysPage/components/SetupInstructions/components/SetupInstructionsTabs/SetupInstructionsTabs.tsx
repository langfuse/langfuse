import { useState } from "react";
import { Braces, SquareTerminal, type IconComponent } from "@langfuse/icons";
import { SiClaude, SiGithubcopilot, SiOpenai } from "@langfuse/icons/si";

import { InlineButton } from "@/src/components/design-system/InlineButton/InlineButton";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import type { AgentSetupInstructions } from "@/src/features/ai-gateway/types/agentSetupInstructions";
import { AgentInstructionsPanel } from "@/src/features/ai-gateway/components/GatewayApiKeysPage/components/SetupInstructions/components/AgentInstructionsPanel";
import {
  AgentVariantTabs,
  type AgentVariant,
} from "@/src/features/ai-gateway/components/GatewayApiKeysPage/components/SetupInstructions/components/AgentVariantTabs";

type AgentId = AgentSetupInstructions["id"];
type VariantTabId = "claude" | "copilot";
type TabId =
  | Exclude<
      AgentId,
      "claude-code" | "claude-desktop" | "copilot-cli" | "copilot-desktop"
    >
  | VariantTabId;

const VARIANT_TABS: Record<
  VariantTabId,
  { ariaLabel: string; variants: AgentVariant[] }
> = {
  claude: {
    ariaLabel: "Claude app",
    variants: [
      { id: "claude-desktop", label: "Desktop" },
      { id: "claude-code", label: "Code" },
    ],
  },
  copilot: {
    ariaLabel: "GitHub Copilot app",
    variants: [
      { id: "copilot-desktop", label: "Desktop" },
      { id: "copilot-cli", label: "CLI" },
    ],
  },
};

const DEFAULT_TAB: TabId = "api";

const TABS: { id: TabId; label: string; icon: IconComponent }[] = [
  { id: "api", label: "API", icon: Braces },
  { id: "claude", label: "Claude", icon: SiClaude },
  { id: "codex", label: "Codex", icon: SiOpenai },
  { id: "opencode", label: "OpenCode", icon: SquareTerminal },
  { id: "copilot", label: "GitHub Copilot", icon: SiGithubcopilot },
];

function isVariantTabId(value: string): value is VariantTabId {
  return value in VARIANT_TABS;
}

type SetupInstructionsTabsProps = {
  organizationId: string;
  instructions: AgentSetupInstructions[];
  /** Shows every step without the "Show all steps" peek. */
  defaultExpanded?: boolean;
};

export function SetupInstructionsTabs({
  organizationId,
  instructions,
  defaultExpanded,
}: SetupInstructionsTabsProps) {
  const [activeTab, setActiveTab] = useState<string>(DEFAULT_TAB);
  const [activeVariants, setActiveVariants] = useState<
    Record<VariantTabId, AgentId>
  >({ claude: "claude-desktop", copilot: "copilot-desktop" });

  const findEntry = (id: string) =>
    instructions.find((entry) => entry.id === id);
  const activeEntry =
    findEntry(
      isVariantTabId(activeTab) ? activeVariants[activeTab] : activeTab,
    ) ?? instructions[0];

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-col gap-1">
        <h3 className="font-bold">Usage instructions</h3>
        <p className="text-muted-foreground">
          Call the gateway from your code or connect an AI tool to it. Each tab
          has the steps for one tool.{" "}
          {activeEntry ? (
            <InlineButton
              text={
                activeEntry.id === "api"
                  ? "How to call the gateway API"
                  : `How to connect ${activeEntry.label}`
              }
              href={activeEntry.docsUrl}
            />
          ) : null}
        </p>
      </div>
      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <div className="flex h-9 items-center border-b">
          <Tabs.List
            variant="underline"
            overflow="menu"
            aria-label="Setup instructions"
          >
            {TABS.map((tab) => (
              <Tabs.Trigger
                key={tab.id}
                value={tab.id}
                label={tab.label}
                icon={tab.icon}
              />
            ))}
          </Tabs.List>
        </div>
        {TABS.map((tab) => {
          if (isVariantTabId(tab.id)) {
            const variantTabId = tab.id;
            return (
              <Tabs.Content key={tab.id} value={tab.id}>
                <div className="pt-4">
                  <AgentVariantTabs
                    organizationId={organizationId}
                    instructions={instructions}
                    {...VARIANT_TABS[variantTabId]}
                    defaultExpanded={defaultExpanded}
                    value={activeVariants[variantTabId]}
                    onValueChange={(next) =>
                      setActiveVariants((current) => ({
                        ...current,
                        [variantTabId]: next,
                      }))
                    }
                  />
                </div>
              </Tabs.Content>
            );
          }
          const entry = findEntry(tab.id);
          return entry ? (
            <Tabs.Content key={tab.id} value={tab.id}>
              <div className="pt-4">
                <AgentInstructionsPanel
                  organizationId={organizationId}
                  instructions={entry}
                  defaultExpanded={defaultExpanded}
                />
              </div>
            </Tabs.Content>
          ) : null;
        })}
      </Tabs>
    </div>
  );
}
