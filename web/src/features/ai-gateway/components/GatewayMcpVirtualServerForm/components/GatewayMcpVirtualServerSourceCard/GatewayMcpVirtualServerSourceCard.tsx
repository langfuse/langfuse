import { ArrowUpRight, Trash2 } from "@langfuse/icons";

import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Button } from "@/src/components/design-system/Button/Button";
import { Card } from "@/src/components/design-system/Card/Card";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { Tag } from "@/src/components/design-system/Tag/Tag";
import type { VirtualServerSourceAuthState } from "@/src/features/ai-gateway/components/GatewayMcpVirtualServerForm/fns/getVirtualServerSourceAuthState";

export type GatewayMcpVirtualServerSourceCardProps = {
  serverName: string;
  selectedTools: readonly string[];
  totalToolCount: number | null;
  authState: VirtualServerSourceAuthState;
  settingsHref?: string;
  readOnly?: boolean;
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
  onChooseTools,
  onAuthenticate,
  onRemove,
}: GatewayMcpVirtualServerSourceCardProps) {
  const needsUserAuth =
    authState === "needs_user_oauth" || authState === "needs_user_api_key";
  const needsSharedAuth = authState === "needs_shared_credential";
  const isReady = !needsUserAuth && !needsSharedAuth;
  const subtitle = getSourceSubtitle(
    needsUserAuth,
    needsSharedAuth,
    selectedTools.length,
    totalToolCount,
  );

  return (
    <Card>
      <div className="flex flex-col gap-3 p-3.5">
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
                      icon:
                        authState === "needs_user_oauth"
                          ? ArrowUpRight
                          : undefined,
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
            Configure shared credentials for {serverName} in its settings to
            list its tools.
          </Banner>
        ) : null}

        {isReady && selectedTools.length === 0 ? (
          <p className="text-muted-foreground text-xs">
            No tools selected yet.
          </p>
        ) : null}

        {isReady && selectedTools.length > 0 ? (
          <div className="ph-no-capture flex flex-wrap gap-1.5">
            {selectedTools.map((toolName) => (
              <Tag key={toolName} text={toolName} />
            ))}
          </div>
        ) : null}
      </div>
    </Card>
  );
}

function getSourceSubtitle(
  needsUserAuth: boolean,
  needsSharedAuth: boolean,
  selectedCount: number,
  totalToolCount: number | null,
): string {
  if (needsUserAuth) return "Not authenticated";
  if (needsSharedAuth) return "Needs credentials";
  if (totalToolCount !== null)
    return `${selectedCount} of ${totalToolCount} tools`;
  return `${selectedCount} ${selectedCount === 1 ? "tool" : "tools"} selected`;
}
