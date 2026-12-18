import { useState } from "react";

import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Checkbox } from "@/src/components/design-system/Checkbox/Checkbox";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { InlineButton } from "@/src/components/design-system/InlineButton/InlineButton";
import { SkeletonText } from "@/src/components/design-system/SkeletonText/SkeletonText";
import {
  GatewayMcpUserCredentialSection,
  type GatewayMcpUserCredentialSectionProps,
} from "@/src/features/ai-gateway/components/GatewayMcpConnectPanel/components/GatewayMcpUserCredentialSection/GatewayMcpUserCredentialSection";
import { GatewayMcpToolTypeBadge } from "@/src/features/ai-gateway/components/GatewayMcpToolTypeBadge/GatewayMcpToolTypeBadge";
import { GatewayMcpToolsFilterBar } from "@/src/features/ai-gateway/components/GatewayMcpToolsFilterBar/GatewayMcpToolsFilterBar";
import { getVirtualServerSourceAuthState } from "@/src/features/ai-gateway/components/GatewayMcpVirtualServerForm/fns/getVirtualServerSourceAuthState";
import {
  filterGatewayMcpTools,
  type GatewayMcpToolTypeFilter,
} from "@/src/features/ai-gateway/fns/filterGatewayMcpTools";
import type { GatewayMcpSelectableSourceRow } from "@/src/features/ai-gateway/types/gatewayMcpServer";
import type { GatewayMcpTool } from "@/src/features/ai-gateway/types/gatewayMcpTool";

export type ChooseToolsStepProps = {
  server: GatewayMcpSelectableSourceRow;
  canGoBack: boolean;
  tools: readonly GatewayMcpTool[];
  isLoadingTools: boolean;
  toolsError: string | null;
  selectedTools: readonly string[];
  settingsHref?: string;
  userCredential?: GatewayMcpUserCredentialSectionProps;
  onBack?: () => void;
  onChangeSelectedTools: (tools: string[]) => void;
  onDone: () => void;
};

export function ChooseToolsStep({
  server,
  canGoBack,
  tools,
  isLoadingTools,
  toolsError,
  selectedTools,
  settingsHref,
  userCredential,
  onBack,
  onChangeSelectedTools,
  onDone,
}: ChooseToolsStepProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState<GatewayMcpToolTypeFilter>("all");
  const [showApiKeyEntry, setShowApiKeyEntry] = useState(false);

  const authState = getVirtualServerSourceAuthState(server);
  const { counts, effectiveTypeFilter, filteredTools } = filterGatewayMcpTools(
    tools,
    { searchQuery, typeFilter },
  );
  const selectedSet = new Set(selectedTools);
  const visibleSelectedCount = filteredTools.filter((tool) =>
    selectedSet.has(tool.name),
  ).length;
  const allVisibleSelected =
    filteredTools.length > 0 && visibleSelectedCount === filteredTools.length;
  const isFiltered =
    searchQuery.trim().length > 0 || effectiveTypeFilter !== "all";

  const handleToggleTool = (toolName: string) => {
    onChangeSelectedTools(
      selectedSet.has(toolName)
        ? selectedTools.filter((name) => name !== toolName)
        : [...selectedTools, toolName],
    );
  };

  const handleToggleAllVisible = () => {
    if (allVisibleSelected) {
      const visibleNames = new Set(filteredTools.map((tool) => tool.name));
      onChangeSelectedTools(
        selectedTools.filter((name) => !visibleNames.has(name)),
      );
      return;
    }
    const additions = filteredTools
      .map((tool) => tool.name)
      .filter((name) => !selectedSet.has(name));
    onChangeSelectedTools([...selectedTools, ...additions]);
  };

  const handleAuthenticate = () => {
    if (userCredential?.mode === "oauth") {
      Promise.resolve(userCredential.onAuthorize()).catch(() => {});
      return;
    }
    setShowApiKeyEntry(true);
  };

  return (
    <Dialog
      title={`Choose ${server.name} tools`}
      back={canGoBack && onBack ? { onClick: onBack } : undefined}
      size="md"
      noCapture
      actions={[{ label: "Done", onClick: onDone }]}
    >
      <Dialog.Body>
        <div className="flex flex-col gap-3">
          {authState === "ready" ? (
            <GatewayMcpToolsFilterBar
              searchQuery={searchQuery}
              searchPlaceholder={`Search ${server.name} tools`}
              typeFilter={effectiveTypeFilter}
              counts={counts}
              isLoading={isLoadingTools}
              onSearchChange={setSearchQuery}
              onTypeFilterChange={setTypeFilter}
            />
          ) : null}

          {authState === "needs_user_oauth" ||
          authState === "needs_user_api_key" ? (
            <div className="flex min-h-48 flex-col gap-3">
              <Banner
                variant="warning"
                title={`Authenticate with ${server.name} to see its tools`}
                actions={
                  userCredential && !showApiKeyEntry
                    ? [
                        {
                          text: "Authenticate",
                          isLoading:
                            userCredential.mode === "oauth"
                              ? userCredential.isAuthorizing
                              : false,
                          onClick: handleAuthenticate,
                        },
                      ]
                    : undefined
                }
              >
                It uses per-user credentials, so tools can only be listed with
                your own account.
              </Banner>
              {showApiKeyEntry && userCredential?.mode === "api_key" ? (
                <div className="rounded-lg border p-3">
                  <GatewayMcpUserCredentialSection {...userCredential} />
                </div>
              ) : null}
              {userCredential?.mode === "oauth" &&
              userCredential.errorMessage ? (
                <Banner variant="error">{userCredential.errorMessage}</Banner>
              ) : null}
            </div>
          ) : null}

          {authState === "needs_shared_credential" ? (
            <div className="min-h-48">
              <Banner
                variant="warning"
                title={`Configure credentials for ${server.name}`}
                actions={
                  settingsHref
                    ? [{ text: "Open settings", href: settingsHref }]
                    : undefined
                }
              >
                This server uses shared credentials that haven&apos;t been
                configured yet. Add them in the server&apos;s Settings tab to
                browse its tools.
              </Banner>
            </div>
          ) : null}

          {authState === "ready" ? (
            <ToolsChecklist
              tools={tools}
              filteredTools={filteredTools}
              selectedSet={selectedSet}
              isLoading={isLoadingTools}
              error={toolsError}
              isFiltered={isFiltered}
              allVisibleSelected={allVisibleSelected}
              someVisibleSelected={
                visibleSelectedCount > 0 && !allVisibleSelected
              }
              onToggleTool={handleToggleTool}
              onToggleAllVisible={handleToggleAllVisible}
              onClear={() => onChangeSelectedTools([])}
            />
          ) : null}
        </div>
      </Dialog.Body>
    </Dialog>
  );
}

function ToolsChecklist({
  tools,
  filteredTools,
  selectedSet,
  isLoading,
  error,
  isFiltered,
  allVisibleSelected,
  someVisibleSelected,
  onToggleTool,
  onToggleAllVisible,
  onClear,
}: {
  tools: readonly GatewayMcpTool[];
  filteredTools: readonly GatewayMcpTool[];
  selectedSet: ReadonlySet<string>;
  isLoading: boolean;
  error: string | null;
  isFiltered: boolean;
  allVisibleSelected: boolean;
  someVisibleSelected: boolean;
  onToggleTool: (toolName: string) => void;
  onToggleAllVisible: () => void;
  onClear: () => void;
}) {
  if (isLoading) {
    return (
      <div className="flex flex-col divide-y rounded-lg border">
        {Array.from({ length: 5 }).map((_, index) => (
          <div key={index} className="flex items-center gap-3 px-3 py-3">
            <div className="bg-skeleton size-4 rounded" />
            <div className="flex flex-1 flex-col gap-1.5">
              <SkeletonText length={18} />
              <SkeletonText length={42} />
            </div>
          </div>
        ))}
      </div>
    );
  }
  if (error !== null && tools.length === 0) {
    return (
      <Banner variant="error" title="Could not load tools">
        <span className="ph-no-capture">{error}</span>
      </Banner>
    );
  }
  if (tools.length === 0) {
    return (
      <div className="text-muted-foreground rounded-lg border border-dashed py-10 text-center text-sm">
        This MCP server doesn&apos;t expose any tools.
      </div>
    );
  }

  const headerChecked = resolveHeaderChecked(
    allVisibleSelected,
    someVisibleSelected,
  );

  return (
    <div className="flex flex-col overflow-hidden rounded-lg border">
      <div className="bg-surface-sunken flex items-center justify-between gap-2 border-b px-3 py-2">
        <label className="flex cursor-pointer items-center gap-2.5 text-xs font-bold select-none">
          <Checkbox
            checked={headerChecked}
            disabled={filteredTools.length === 0}
            onCheckedChange={onToggleAllVisible}
            aria-label={
              isFiltered ? "Select all matching tools" : "Select all tools"
            }
          />
          <span className="text-foreground">
            {isFiltered
              ? `Select all matching (${filteredTools.length})`
              : "Select all"}
          </span>
        </label>
        <div className="flex items-center gap-2 text-xs">
          <span className="text-muted-foreground tabular-nums">
            {selectedSet.size} of {tools.length} selected
          </span>
          {selectedSet.size > 0 ? (
            <InlineButton text="Clear" onClick={onClear} />
          ) : null}
        </div>
      </div>

      {filteredTools.length === 0 ? (
        <div className="text-muted-foreground py-10 text-center text-sm">
          No tools match the current filters.
        </div>
      ) : (
        <div className="max-h-[45vh] divide-y overflow-y-auto">
          {filteredTools.map((tool) => (
            <label
              key={tool.name}
              className="hover:bg-accent/40 flex cursor-pointer items-start gap-3 px-3 py-2.5 transition-colors"
            >
              <span className="pt-0.5">
                <Checkbox
                  checked={selectedSet.has(tool.name)}
                  onCheckedChange={() => onToggleTool(tool.name)}
                  aria-label={tool.name}
                />
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span
                  className="ph-no-capture text-foreground truncate font-mono text-sm font-bold"
                  title={tool.name}
                >
                  {tool.name}
                </span>
                {tool.description ? (
                  <span className="ph-no-capture text-muted-foreground line-clamp-2 text-xs">
                    {tool.description}
                  </span>
                ) : null}
              </span>
              {tool.type !== "unspecified" ? (
                <span className="shrink-0 pt-0.5">
                  <GatewayMcpToolTypeBadge type={tool.type} />
                </span>
              ) : null}
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

function resolveHeaderChecked(
  allVisibleSelected: boolean,
  someVisibleSelected: boolean,
): boolean | "indeterminate" {
  if (allVisibleSelected) return true;
  if (someVisibleSelected) return "indeterminate";
  return false;
}
