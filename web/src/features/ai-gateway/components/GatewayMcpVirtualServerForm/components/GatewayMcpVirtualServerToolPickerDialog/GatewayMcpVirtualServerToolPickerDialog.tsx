import { useState } from "react";
import { ArrowUpRight, Lock } from "@langfuse/icons";

import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Checkbox } from "@/src/components/design-system/Checkbox/Checkbox";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { InlineButton } from "@/src/components/design-system/InlineButton/InlineButton";
import { SkeletonText } from "@/src/components/design-system/SkeletonText/SkeletonText";
import { SearchInput } from "@/src/components/design-system/fields/SearchInput/SearchInput";
import {
  GatewayMcpUserCredentialSection,
  type GatewayMcpUserCredentialSectionProps,
} from "@/src/features/ai-gateway/components/GatewayMcpConnectPanel/components/GatewayMcpUserCredentialSection/GatewayMcpUserCredentialSection";
import { GatewayMcpToolTypeBadge } from "@/src/features/ai-gateway/components/GatewayMcpToolTypeBadge/GatewayMcpToolTypeBadge";
import { GatewayMcpToolsFilterBar } from "@/src/features/ai-gateway/components/GatewayMcpToolsFilterBar/GatewayMcpToolsFilterBar";
import { getVirtualServerSourceAuthState } from "@/src/features/ai-gateway/components/GatewayMcpVirtualServerForm/fns/getVirtualServerSourceAuthState";
import { GATEWAY_MCP_VIRTUAL_PICKER_SEARCH_THRESHOLD } from "@/src/features/ai-gateway/constants/gatewayMcpServers";
import {
  filterGatewayMcpTools,
  type GatewayMcpToolTypeFilter,
} from "@/src/features/ai-gateway/fns/filterGatewayMcpTools";
import { getMcpServerInitialsBadge } from "@/src/features/ai-gateway/fns/getMcpServerInitialsBadge";
import type { GatewayMcpSelectableSourceRow } from "@/src/features/ai-gateway/types/gatewayMcpServer";
import type { GatewayMcpTool } from "@/src/features/ai-gateway/types/gatewayMcpTool";
import { cn } from "@/src/utils/tailwind";

export type GatewayMcpVirtualServerToolPickerDialogProps =
  | {
      step: "add-server";
      availableServers: readonly GatewayMcpSelectableSourceRow[];
      isLoadingServers: boolean;
      onSelectServer: (server: GatewayMcpSelectableSourceRow) => void;
    }
  | {
      step: "choose-tools";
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

export function GatewayMcpVirtualServerToolPickerDialog(
  props: GatewayMcpVirtualServerToolPickerDialogProps,
) {
  return props.step === "add-server" ? (
    <AddServerView {...props} />
  ) : (
    <ChooseToolsView {...props} />
  );
}

function AddServerView({
  availableServers,
  isLoadingServers,
  onSelectServer,
}: Extract<
  GatewayMcpVirtualServerToolPickerDialogProps,
  { step: "add-server" }
>) {
  const [searchQuery, setSearchQuery] = useState("");
  const query = searchQuery.trim().toLowerCase();
  const servers = query
    ? availableServers.filter((s) => s.name.toLowerCase().includes(query))
    : availableServers;

  return (
    <Dialog
      title="Add server"
      description="Pick a server, then choose which of its tools to include."
      size="md"
      hideCloseButton
      noCapture
    >
      <Dialog.Body>
        <div className="flex flex-col gap-3">
          {availableServers.length >
          GATEWAY_MCP_VIRTUAL_PICKER_SEARCH_THRESHOLD ? (
            <SearchInput
              value={searchQuery}
              placeholder="Search servers"
              aria-label="Search servers"
              onChange={setSearchQuery}
              onSubmit={setSearchQuery}
            />
          ) : null}

          {isLoadingServers ? (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="bg-skeleton h-16 rounded-lg" />
              ))}
            </div>
          ) : null}

          {!isLoadingServers && servers.length === 0 ? (
            <div className="text-muted-foreground rounded-lg border border-dashed py-10 text-center text-sm">
              {query
                ? "No MCP servers match your search."
                : "All configured MCP servers have already been added."}
            </div>
          ) : null}

          {!isLoadingServers && servers.length > 0 ? (
            <div className="grid max-h-[55vh] grid-cols-1 gap-2.5 overflow-y-auto sm:grid-cols-2">
              {servers.map((server) => {
                const { initials, toneClassName } = getMcpServerInitialsBadge(
                  server.name,
                );
                const authState = getVirtualServerSourceAuthState(server);
                const subtitle = getPickerSubtitle(server, authState);

                return (
                  <button
                    key={server.id}
                    type="button"
                    onClick={() => onSelectServer(server)}
                    className="bg-card hover:bg-accent/50 focus-visible:ring-ring flex cursor-pointer items-center gap-3 rounded-lg border p-3 text-left transition-colors focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-hidden"
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        "flex size-9 shrink-0 items-center justify-center rounded-md font-mono text-xs font-bold",
                        toneClassName,
                      )}
                    >
                      {initials}
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span
                        className="ph-no-capture text-foreground truncate font-mono text-sm font-bold"
                        title={server.name}
                      >
                        {server.name}
                      </span>
                      {subtitle ? (
                        <span className="text-muted-foreground text-xs">
                          {subtitle}
                        </span>
                      ) : null}
                    </span>
                    {authState !== "ready" ? (
                      <Lock
                        size="base"
                        color="muted"
                        aria-label="Authentication required"
                      />
                    ) : null}
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>
      </Dialog.Body>
    </Dialog>
  );
}

function getPickerSubtitle(
  server: GatewayMcpSelectableSourceRow,
  authState: ReturnType<typeof getVirtualServerSourceAuthState>,
): string | null {
  if (authState === "needs_user_oauth" || authState === "needs_user_api_key") {
    return "Needs sign-in";
  }
  if (authState === "needs_shared_credential") return "Needs credentials";
  if (server.cachedToolCount === null) return null;
  return `${server.cachedToolCount} ${server.cachedToolCount === 1 ? "tool" : "tools"}`;
}

function ChooseToolsView({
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
}: Extract<
  GatewayMcpVirtualServerToolPickerDialogProps,
  { step: "choose-tools" }
>) {
  const [searchQuery, setSearchQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState<GatewayMcpToolTypeFilter>("all");
  const [showApiKeyEntry, setShowApiKeyEntry] = useState(false);

  const authState = getVirtualServerSourceAuthState(server);
  const { counts, effectiveTypeFilter, filteredTools } = filterGatewayMcpTools(
    tools,
    { searchQuery, typeFilter },
  );
  const selectedSet = new Set(selectedTools);
  const visibleSelectedCount = filteredTools.filter((t) =>
    selectedSet.has(t.name),
  ).length;
  const allVisibleSelected =
    filteredTools.length > 0 && visibleSelectedCount === filteredTools.length;
  const isFiltered =
    searchQuery.trim().length > 0 || effectiveTypeFilter !== "all";

  const toggleTool = (toolName: string) =>
    onChangeSelectedTools(
      selectedSet.has(toolName)
        ? selectedTools.filter((name) => name !== toolName)
        : [...selectedTools, toolName],
    );

  const toggleAllVisible = () => {
    if (allVisibleSelected) {
      const visible = new Set(filteredTools.map((t) => t.name));
      onChangeSelectedTools(selectedTools.filter((name) => !visible.has(name)));
    } else {
      onChangeSelectedTools([
        ...selectedTools,
        ...filteredTools
          .map((t) => t.name)
          .filter((name) => !selectedSet.has(name)),
      ]);
    }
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
                          icon:
                            userCredential.mode === "oauth"
                              ? ArrowUpRight
                              : undefined,
                          onClick: () => {
                            if (userCredential.mode === "oauth") {
                              Promise.resolve(
                                userCredential.onAuthorize(),
                              ).catch(() => {});
                            } else {
                              setShowApiKeyEntry(true);
                            }
                          },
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
            <>
              <GatewayMcpToolsFilterBar
                searchQuery={searchQuery}
                searchPlaceholder={`Search ${server.name} tools`}
                typeFilter={effectiveTypeFilter}
                counts={counts}
                isLoading={isLoadingTools}
                onSearchChange={setSearchQuery}
                onTypeFilterChange={setTypeFilter}
              />

              {isLoadingTools ? (
                <div className="flex flex-col divide-y rounded-lg border">
                  {[0, 1, 2, 3, 4].map((i) => (
                    <div key={i} className="flex items-center gap-3 px-3 py-3">
                      <div className="bg-skeleton size-4 rounded" />
                      <div className="flex flex-1 flex-col gap-1.5">
                        <SkeletonText length={18} />
                        <SkeletonText length={42} />
                      </div>
                    </div>
                  ))}
                </div>
              ) : null}

              {!isLoadingTools && toolsError && tools.length === 0 ? (
                <Banner variant="error" title="Could not load tools">
                  <span className="ph-no-capture">{toolsError}</span>
                </Banner>
              ) : null}

              {!isLoadingTools && !toolsError && tools.length === 0 ? (
                <div className="text-muted-foreground rounded-lg border border-dashed py-10 text-center text-sm">
                  This MCP server doesn&apos;t expose any tools.
                </div>
              ) : null}

              {!isLoadingTools && tools.length > 0 ? (
                <div className="flex flex-col overflow-hidden rounded-lg border">
                  <div className="bg-surface-sunken flex items-center justify-between gap-2 border-b px-3 py-2">
                    <label className="flex cursor-pointer items-center gap-2.5 text-xs font-bold select-none">
                      <Checkbox
                        checked={getHeaderChecked(
                          allVisibleSelected,
                          visibleSelectedCount,
                        )}
                        disabled={filteredTools.length === 0}
                        onCheckedChange={toggleAllVisible}
                        aria-label={
                          isFiltered
                            ? "Select all matching tools"
                            : "Select all tools"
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
                        <InlineButton
                          text="Clear"
                          onClick={() => onChangeSelectedTools([])}
                        />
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
                              onCheckedChange={() => toggleTool(tool.name)}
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
              ) : null}
            </>
          ) : null}
        </div>
      </Dialog.Body>
    </Dialog>
  );
}

function getHeaderChecked(
  allVisibleSelected: boolean,
  visibleSelectedCount: number,
): boolean | "indeterminate" {
  if (allVisibleSelected) return true;
  if (visibleSelectedCount > 0) return "indeterminate";
  return false;
}
