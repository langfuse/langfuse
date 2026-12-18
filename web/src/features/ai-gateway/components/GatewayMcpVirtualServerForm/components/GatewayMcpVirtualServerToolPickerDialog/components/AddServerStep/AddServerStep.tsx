import { useState } from "react";
import { Lock } from "@langfuse/icons";

import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { SearchInput } from "@/src/components/design-system/fields/SearchInput/SearchInput";
import { getVirtualServerSourceAuthState } from "@/src/features/ai-gateway/components/GatewayMcpVirtualServerForm/fns/getVirtualServerSourceAuthState";
import { GATEWAY_MCP_VIRTUAL_PICKER_SEARCH_THRESHOLD } from "@/src/features/ai-gateway/constants/gatewayMcpServers";
import { getMcpServerInitialsBadge } from "@/src/features/ai-gateway/fns/getMcpServerInitialsBadge";
import type { GatewayMcpSelectableSourceRow } from "@/src/features/ai-gateway/types/gatewayMcpServer";
import { cn } from "@/src/utils/tailwind";

export type AddServerStepProps = {
  availableServers: readonly GatewayMcpSelectableSourceRow[];
  isLoadingServers: boolean;
  onSelectServer: (server: GatewayMcpSelectableSourceRow) => void;
};

export function AddServerStep({
  availableServers,
  isLoadingServers,
  onSelectServer,
}: AddServerStepProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const query = searchQuery.trim().toLowerCase();
  const filteredServers = query
    ? availableServers.filter((server) =>
        server.name.toLowerCase().includes(query),
      )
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

          <ServerGrid
            servers={filteredServers}
            isLoading={isLoadingServers}
            hasQuery={query.length > 0}
            onSelect={onSelectServer}
          />
        </div>
      </Dialog.Body>
    </Dialog>
  );
}

function ServerGrid({
  servers,
  isLoading,
  hasQuery,
  onSelect,
}: {
  servers: readonly GatewayMcpSelectableSourceRow[];
  isLoading: boolean;
  hasQuery: boolean;
  onSelect: (server: GatewayMcpSelectableSourceRow) => void;
}) {
  if (isLoading) {
    return (
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        {Array.from({ length: 4 }).map((_, index) => (
          <div key={index} className="bg-skeleton h-16 rounded-lg" />
        ))}
      </div>
    );
  }
  if (servers.length === 0) {
    return (
      <div className="text-muted-foreground rounded-lg border border-dashed py-10 text-center text-sm">
        {hasQuery
          ? "No MCP servers match your search."
          : "All configured MCP servers have already been added."}
      </div>
    );
  }
  return (
    <div className="grid max-h-[55vh] grid-cols-1 gap-2.5 overflow-y-auto sm:grid-cols-2">
      {servers.map((server) => {
        const { initials, toneClassName } = getMcpServerInitialsBadge(
          server.name,
        );
        const authState = getVirtualServerSourceAuthState(server);
        const subtitle = formatPickerSubtitle(server, authState);

        return (
          <button
            key={server.id}
            type="button"
            onClick={() => onSelect(server)}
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
  );
}

function formatPickerSubtitle(
  server: GatewayMcpSelectableSourceRow,
  authState: ReturnType<typeof getVirtualServerSourceAuthState>,
): string | null {
  if (authState === "needs_user_oauth" || authState === "needs_user_api_key") {
    return "Needs sign-in";
  }
  if (authState === "needs_shared_credential") return "Needs credentials";
  if (server.cachedToolCount === null) return null;
  return server.cachedToolCount === 1
    ? "1 tool"
    : `${server.cachedToolCount} tools`;
}
