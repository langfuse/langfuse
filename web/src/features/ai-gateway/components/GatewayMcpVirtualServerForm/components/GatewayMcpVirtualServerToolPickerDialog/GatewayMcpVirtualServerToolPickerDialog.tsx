import { useState } from "react";
import { ArrowUpRight } from "@langfuse/icons";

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

export type GatewayMcpVirtualServerToolPickerDialogProps = {
  mode: "add" | "edit";
  server: GatewayMcpSelectableSourceRow;
  tools: readonly GatewayMcpTool[];
  isLoadingTools: boolean;
  toolsError: string | null;
  initialSelectedTools: readonly string[];
  isSubmitting?: boolean;
  settingsHref?: string;
  userCredential?: GatewayMcpUserCredentialSectionProps;
  onCancel: () => void;
  onConfirm: (tools: string[]) => void;
};

export function GatewayMcpVirtualServerToolPickerDialog({
  mode,
  server,
  tools,
  isLoadingTools,
  toolsError,
  initialSelectedTools,
  isSubmitting = false,
  settingsHref,
  userCredential,
  onCancel,
  onConfirm,
}: GatewayMcpVirtualServerToolPickerDialogProps) {
  const [selectedTools, setSelectedTools] = useState<string[]>([
    ...initialSelectedTools,
  ]);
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
    setSelectedTools((current) =>
      current.includes(toolName)
        ? current.filter((name) => name !== toolName)
        : [...current, toolName],
    );

  const toggleAllVisible = () => {
    if (allVisibleSelected) {
      const visible = new Set(filteredTools.map((t) => t.name));
      setSelectedTools((current) =>
        current.filter((name) => !visible.has(name)),
      );
      return;
    }
    setSelectedTools((current) => {
      const existing = new Set(current);
      const additions = filteredTools
        .map((t) => t.name)
        .filter((name) => !existing.has(name));
      return [...current, ...additions];
    });
  };

  const confirmLabel = mode === "add" ? "Add server" : "Save";
  const confirmDisabled = selectedTools.length === 0 || isSubmitting;

  return (
    <Dialog
      title={
        mode === "add" ? `Add ${server.name}` : `Edit ${server.name} tools`
      }
      size="md"
      noCapture
      actions={[
        {
          label: "Cancel",
          variant: "secondary",
          onClick: onCancel,
          disabled: isSubmitting,
        },
        {
          label: confirmLabel,
          onClick: () => onConfirm(selectedTools),
          disabled: confirmDisabled,
          loading: isSubmitting,
        },
      ]}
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
                          onClick={() => setSelectedTools([])}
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
