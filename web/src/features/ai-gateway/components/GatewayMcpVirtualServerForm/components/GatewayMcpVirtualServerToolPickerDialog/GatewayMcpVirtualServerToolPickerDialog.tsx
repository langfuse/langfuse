import { useState } from "react";
import { Lock } from "@langfuse/icons";

import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Checkbox } from "@/src/components/design-system/Checkbox/Checkbox";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { InlineButton } from "@/src/components/design-system/InlineButton/InlineButton";
import { SkeletonText } from "@/src/components/design-system/SkeletonText/SkeletonText";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import { SearchInput } from "@/src/components/design-system/fields/SearchInput/SearchInput";
import {
  GatewayMcpUserCredentialSection,
  type GatewayMcpUserCredentialSectionProps,
} from "@/src/features/ai-gateway/components/GatewayMcpConnectPanel/components/GatewayMcpUserCredentialSection/GatewayMcpUserCredentialSection";
import { GatewayMcpToolTypeBadge } from "@/src/features/ai-gateway/components/GatewayMcpToolTypeBadge/GatewayMcpToolTypeBadge";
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

const CORE_TYPE_FILTERS: ReadonlyArray<{
  value: GatewayMcpToolTypeFilter;
  label: string;
}> = [
  { value: "all", label: "All" },
  { value: "read_only", label: "Read-only" },
  { value: "write", label: "Write" },
  { value: "destructive", label: "Destructive" },
];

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
      onToggleTool: (toolName: string) => void;
      onSetSelectedTools: (tools: string[]) => void;
      onDone: () => void;
    };

export function GatewayMcpVirtualServerToolPickerDialog(
  props: GatewayMcpVirtualServerToolPickerDialogProps,
) {
  if (props.step === "add-server") {
    return <AddServerStep {...props} />;
  }
  return <ChooseToolsStep {...props} />;
}

function AddServerStep({
  availableServers,
  isLoadingServers,
  onSelectServer,
}: Extract<
  GatewayMcpVirtualServerToolPickerDialogProps,
  { step: "add-server" }
>) {
  const [searchQuery, setSearchQuery] = useState("");
  const showSearch =
    availableServers.length > GATEWAY_MCP_VIRTUAL_PICKER_SEARCH_THRESHOLD;
  const trimmedQuery = searchQuery.trim().toLowerCase();
  const filteredServers =
    trimmedQuery.length === 0
      ? availableServers
      : availableServers.filter((server) =>
          server.name.toLowerCase().includes(trimmedQuery),
        );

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
          {showSearch ? (
            <SearchInput
              value={searchQuery}
              placeholder="Search servers"
              aria-label="Search servers"
              onChange={setSearchQuery}
              onSubmit={setSearchQuery}
            />
          ) : null}

          <AddServerGridContent
            isLoadingServers={isLoadingServers}
            filteredServers={filteredServers}
            hasSearchQuery={trimmedQuery.length > 0}
            onSelectServer={onSelectServer}
          />
        </div>
      </Dialog.Body>
    </Dialog>
  );
}

function AddServerGridContent({
  isLoadingServers,
  filteredServers,
  hasSearchQuery,
  onSelectServer,
}: {
  isLoadingServers: boolean;
  filteredServers: readonly GatewayMcpSelectableSourceRow[];
  hasSearchQuery: boolean;
  onSelectServer: (server: GatewayMcpSelectableSourceRow) => void;
}) {
  if (isLoadingServers) {
    return (
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <div className="bg-skeleton h-16 rounded-lg" />
        <div className="bg-skeleton h-16 rounded-lg" />
        <div className="bg-skeleton h-16 rounded-lg" />
        <div className="bg-skeleton h-16 rounded-lg" />
      </div>
    );
  }

  if (filteredServers.length === 0) {
    return (
      <div className="text-muted-foreground rounded-lg border border-dashed py-10 text-center text-sm">
        {hasSearchQuery
          ? "No MCP servers match your search."
          : "All configured MCP servers have already been added."}
      </div>
    );
  }

  return (
    <div className="grid max-h-[55vh] grid-cols-1 gap-2.5 overflow-y-auto sm:grid-cols-2">
      {filteredServers.map((server) => (
        <SelectableServerTile
          key={server.id}
          server={server}
          onSelect={onSelectServer}
        />
      ))}
    </div>
  );
}

function SelectableServerTile({
  server,
  onSelect,
}: {
  server: GatewayMcpSelectableSourceRow;
  onSelect: (server: GatewayMcpSelectableSourceRow) => void;
}) {
  const { initials, toneClassName } = getMcpServerInitialsBadge(server.name);
  const authState = getVirtualServerSourceAuthState(server);
  const needsAuth = authState !== "ready";
  const subtitle = formatPickerSubtitle(server, authState);

  const handleClick = () => {
    onSelect(server);
  };

  return (
    <button
      type="button"
      onClick={handleClick}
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
          <span className="text-muted-foreground text-xs">{subtitle}</span>
        ) : null}
      </span>
      {needsAuth ? (
        <Lock size="base" color="muted" aria-label="Authentication required" />
      ) : null}
    </button>
  );
}

function ChooseToolsStep({
  server,
  canGoBack,
  tools,
  isLoadingTools,
  toolsError,
  selectedTools,
  settingsHref,
  userCredential,
  onBack,
  onToggleTool,
  onSetSelectedTools,
  onDone,
}: Extract<
  GatewayMcpVirtualServerToolPickerDialogProps,
  { step: "choose-tools" }
>) {
  const [searchQuery, setSearchQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState<GatewayMcpToolTypeFilter>("all");
  const [showApiKeyEntry, setShowApiKeyEntry] = useState(false);

  const authState = getVirtualServerSourceAuthState(server);
  const needsUserAuth =
    authState === "needs_user_oauth" || authState === "needs_user_api_key";
  const needsSharedAuth = authState === "needs_shared_credential";

  const { counts } = filterGatewayMcpTools(tools, {
    searchQuery: "",
    typeFilter: "all",
  });
  const effectiveTypeFilter =
    typeFilter === "unspecified" && counts.unspecified === 0
      ? "all"
      : typeFilter;
  const { filteredTools } = filterGatewayMcpTools(tools, {
    searchQuery,
    typeFilter: effectiveTypeFilter,
  });

  const typeFilterOptions =
    counts.unspecified > 0
      ? [
          ...CORE_TYPE_FILTERS,
          { value: "unspecified" as const, label: "Unspecified" },
        ]
      : CORE_TYPE_FILTERS;

  const selectedSet = new Set(selectedTools);
  const visibleSelectedCount = filteredTools.filter((tool) =>
    selectedSet.has(tool.name),
  ).length;
  const allVisibleSelected =
    filteredTools.length > 0 && visibleSelectedCount === filteredTools.length;
  const someVisibleSelected =
    visibleSelectedCount > 0 && visibleSelectedCount < filteredTools.length;
  const headerChecked = getSelectAllCheckboxState(
    allVisibleSelected,
    someVisibleSelected,
  );

  const isFiltered =
    searchQuery.trim().length > 0 || effectiveTypeFilter !== "all";

  const handleTypeFilterChange = (value: string) => {
    if (isToolTypeFilter(value)) {
      setTypeFilter(value);
    }
  };

  const handleToggleAllVisible = () => {
    if (allVisibleSelected) {
      const visibleNames = new Set(filteredTools.map((tool) => tool.name));
      onSetSelectedTools(
        selectedTools.filter((name) => !visibleNames.has(name)),
      );
      return;
    }
    const next = [...selectedTools];
    for (const tool of filteredTools) {
      if (!selectedSet.has(tool.name)) {
        next.push(tool.name);
      }
    }
    onSetSelectedTools(next);
  };

  const handleClearSelection = () => {
    onSetSelectedTools([]);
  };

  const handleAuthenticateClick = () => {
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
      actions={[
        {
          label: "Done",
          onClick: onDone,
        },
      ]}
    >
      <Dialog.Body>
        <div className="flex flex-col gap-3">
          {!needsUserAuth && !needsSharedAuth ? (
            <div className="flex flex-wrap items-center gap-2">
              <div className="min-w-44 flex-1">
                <SearchInput
                  value={searchQuery}
                  placeholder={`Search ${server.name} tools`}
                  aria-label={`Search ${server.name} tools`}
                  onChange={setSearchQuery}
                  onSubmit={setSearchQuery}
                />
              </div>
              <div className="overflow-x-auto">
                <Tabs
                  value={effectiveTypeFilter}
                  onValueChange={handleTypeFilterChange}
                >
                  <Tabs.List
                    variant="inset"
                    size="md"
                    aria-label="Filter by tool type"
                  >
                    {typeFilterOptions.map((option) => (
                      <Tabs.Trigger
                        key={option.value}
                        value={option.value}
                        label={option.label}
                        count={
                          isLoadingTools ? undefined : counts[option.value]
                        }
                      />
                    ))}
                  </Tabs.List>
                </Tabs>
              </div>
            </div>
          ) : null}

          <ChooseToolsBodyContent
            serverName={server.name}
            needsUserAuth={needsUserAuth}
            needsSharedAuth={needsSharedAuth}
            isLoadingTools={isLoadingTools}
            toolsError={toolsError}
            tools={tools}
            filteredTools={filteredTools}
            selectedTools={selectedTools}
            selectedSet={selectedSet}
            headerChecked={headerChecked}
            isFiltered={isFiltered}
            settingsHref={settingsHref}
            userCredential={userCredential}
            showApiKeyEntry={showApiKeyEntry}
            onAuthenticateClick={handleAuthenticateClick}
            onToggleAllVisible={handleToggleAllVisible}
            onClearSelection={handleClearSelection}
            onToggleTool={onToggleTool}
          />
        </div>
      </Dialog.Body>
    </Dialog>
  );
}

function ChooseToolsBodyContent({
  serverName,
  needsUserAuth,
  needsSharedAuth,
  isLoadingTools,
  toolsError,
  tools,
  filteredTools,
  selectedTools,
  selectedSet,
  headerChecked,
  isFiltered,
  settingsHref,
  userCredential,
  showApiKeyEntry,
  onAuthenticateClick,
  onToggleAllVisible,
  onClearSelection,
  onToggleTool,
}: {
  serverName: string;
  needsUserAuth: boolean;
  needsSharedAuth: boolean;
  isLoadingTools: boolean;
  toolsError: string | null;
  tools: readonly GatewayMcpTool[];
  filteredTools: readonly GatewayMcpTool[];
  selectedTools: readonly string[];
  selectedSet: ReadonlySet<string>;
  headerChecked: boolean | "indeterminate";
  isFiltered: boolean;
  settingsHref?: string;
  userCredential?: GatewayMcpUserCredentialSectionProps;
  showApiKeyEntry: boolean;
  onAuthenticateClick: () => void;
  onToggleAllVisible: () => void;
  onClearSelection: () => void;
  onToggleTool: (toolName: string) => void;
}) {
  if (needsUserAuth) {
    return (
      <div className="flex min-h-48 flex-col gap-3">
        <Banner
          variant="warning"
          title={`Authenticate with ${serverName} to see its tools`}
          actions={
            userCredential && !showApiKeyEntry
              ? [
                  {
                    text: "Authenticate",
                    isLoading:
                      userCredential.mode === "oauth"
                        ? userCredential.isAuthorizing
                        : false,
                    onClick: onAuthenticateClick,
                  },
                ]
              : undefined
          }
        >
          It uses per-user credentials, so tools can only be listed with your
          own account.
        </Banner>
        {showApiKeyEntry && userCredential?.mode === "api_key" ? (
          <div className="rounded-lg border p-3">
            <GatewayMcpUserCredentialSection {...userCredential} />
          </div>
        ) : null}
        {userCredential?.mode === "oauth" && userCredential.errorMessage ? (
          <Banner variant="error">{userCredential.errorMessage}</Banner>
        ) : null}
      </div>
    );
  }

  if (needsSharedAuth) {
    return (
      <div className="min-h-48">
        <Banner
          variant="warning"
          title={`Configure credentials for ${serverName}`}
          actions={
            settingsHref
              ? [{ text: "Open settings", href: settingsHref }]
              : undefined
          }
        >
          This server uses shared credentials that haven&apos;t been configured
          yet. Add them in the server&apos;s Settings tab to browse its tools.
        </Banner>
      </div>
    );
  }

  if (isLoadingTools) {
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

  if (toolsError !== null && tools.length === 0) {
    return (
      <Banner variant="error" title="Could not load tools">
        <span className="ph-no-capture">{toolsError}</span>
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
            {selectedTools.length} of {tools.length} selected
          </span>
          {selectedTools.length > 0 ? (
            <InlineButton text="Clear" onClick={onClearSelection} />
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
            <ToolOptionRow
              key={tool.name}
              tool={tool}
              checked={selectedSet.has(tool.name)}
              onToggle={onToggleTool}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function ToolOptionRow({
  tool,
  checked,
  onToggle,
}: {
  tool: GatewayMcpTool;
  checked: boolean;
  onToggle: (toolName: string) => void;
}) {
  const handleCheckedChange = () => {
    onToggle(tool.name);
  };

  return (
    <label className="hover:bg-accent/40 flex cursor-pointer items-start gap-3 px-3 py-2.5 transition-colors">
      <span className="pt-0.5">
        <Checkbox
          checked={checked}
          onCheckedChange={handleCheckedChange}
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
  );
}

function getSelectAllCheckboxState(
  allVisibleSelected: boolean,
  someVisibleSelected: boolean,
): boolean | "indeterminate" {
  if (allVisibleSelected) return true;
  if (someVisibleSelected) return "indeterminate";
  return false;
}

function formatPickerSubtitle(
  server: GatewayMcpSelectableSourceRow,
  authState: ReturnType<typeof getVirtualServerSourceAuthState>,
): string | null {
  if (authState === "needs_user_oauth" || authState === "needs_user_api_key") {
    return "Needs sign-in";
  }
  if (authState === "needs_shared_credential") {
    return "Needs credentials";
  }
  if (server.cachedToolCount !== null) {
    return server.cachedToolCount === 1
      ? "1 tool"
      : `${server.cachedToolCount} tools`;
  }
  return null;
}

function isToolTypeFilter(value: string): value is GatewayMcpToolTypeFilter {
  return (
    value === "all" ||
    value === "read_only" ||
    value === "write" ||
    value === "destructive" ||
    value === "unspecified"
  );
}
