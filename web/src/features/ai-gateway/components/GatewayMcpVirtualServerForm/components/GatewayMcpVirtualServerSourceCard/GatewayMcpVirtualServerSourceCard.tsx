import { Trash2 } from "@langfuse/icons";

import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Button } from "@/src/components/design-system/Button/Button";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import type { VirtualServerSourceAuthState } from "@/src/features/ai-gateway/components/GatewayMcpVirtualServerForm/fns/getVirtualServerSourceAuthState";

export type GatewayMcpVirtualServerSourceCardProps = {
  serverName: string;
  selectedTools: readonly string[];
  totalToolCount: number | null;
  authState: VirtualServerSourceAuthState;
  settingsHref?: string;
  readOnly?: boolean;
  isAuthorizing?: boolean;
  onChooseTools: () => void;
  onAuthenticate: () => void;
  onRemove: () => void;
};

export function GatewayMcpVirtualServerSourceCard({
  serverName,
  selectedTools,
  totalToolCount,
  authState,
  settingsHref,
  readOnly = false,
  isAuthorizing = false,
  onChooseTools,
  onAuthenticate,
  onRemove,
}: GatewayMcpVirtualServerSourceCardProps) {
  const needsUserAuth =
    authState === "needs_user_oauth" || authState === "needs_user_api_key";
  const needsSharedAuth = authState === "needs_shared_credential";
  const subtitle = formatSourceSubtitle({
    authState,
    selectedCount: selectedTools.length,
    totalToolCount,
  });

  return (
    <div className="bg-card flex flex-col gap-3 rounded-lg border p-3.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-baseline gap-2">
          <span
            className="ph-no-capture truncate font-mono text-sm font-bold"
            title={serverName}
          >
            {serverName}
          </span>
          <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
            {subtitle}
          </span>
        </div>

        {!readOnly ? (
          <div className="flex shrink-0 items-center gap-1">
            {!needsUserAuth && !needsSharedAuth ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                text="Choose tools"
                onClick={onChooseTools}
              />
            ) : null}
            <IconButton
              type="button"
              variant="ghost"
              size="sm"
              icon={Trash2}
              label={`Remove ${serverName}`}
              onClick={onRemove}
            />
          </div>
        ) : null}
      </div>

      {needsUserAuth ? (
        <Banner
          variant="warning"
          actions={
            !readOnly
              ? [
                  {
                    text: "Authenticate",
                    isLoading: isAuthorizing,
                    onClick: onAuthenticate,
                  },
                ]
              : undefined
          }
        >
          Authenticate with {serverName} to list its tools. It uses per-user
          credentials, so tools can only be listed with your own account.
        </Banner>
      ) : null}

      {needsSharedAuth ? (
        <Banner
          variant="warning"
          actions={
            settingsHref
              ? [{ text: "Open settings", href: settingsHref }]
              : undefined
          }
        >
          Configure shared credentials for {serverName} in its settings to list
          its tools.
        </Banner>
      ) : null}

      {!needsUserAuth && !needsSharedAuth ? (
        <SelectedToolsSummary selectedTools={selectedTools} />
      ) : null}
    </div>
  );
}

function SelectedToolsSummary({
  selectedTools,
}: {
  selectedTools: readonly string[];
}) {
  if (selectedTools.length === 0) {
    return (
      <p className="text-muted-foreground text-xs">No tools selected yet.</p>
    );
  }
  return (
    <div className="ph-no-capture flex flex-wrap gap-1.5">
      {selectedTools.map((toolName) => (
        <span
          key={toolName}
          className="bg-surface-sunken text-foreground rounded border px-2 py-0.5 font-mono text-xs"
        >
          {toolName}
        </span>
      ))}
    </div>
  );
}

function formatSourceSubtitle({
  authState,
  selectedCount,
  totalToolCount,
}: {
  authState: VirtualServerSourceAuthState;
  selectedCount: number;
  totalToolCount: number | null;
}): string {
  if (authState === "needs_user_oauth" || authState === "needs_user_api_key") {
    return "Not authenticated";
  }
  if (authState === "needs_shared_credential") {
    return "Needs credentials";
  }
  if (totalToolCount !== null) {
    return `${selectedCount} of ${totalToolCount} tools`;
  }
  return selectedCount === 1
    ? "1 tool selected"
    : `${selectedCount} tools selected`;
}
