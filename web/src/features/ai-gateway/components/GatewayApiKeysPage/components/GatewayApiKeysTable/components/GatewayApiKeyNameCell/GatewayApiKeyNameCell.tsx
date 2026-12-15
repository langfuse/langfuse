import { clsx } from "clsx";

import { Badge } from "@/src/components/design-system/Badge/Badge";

type GatewayApiKeyNameCellProps = {
  /** A key without a name (null or empty) shows its masked key alone. */
  name: string | null | undefined;
  displaySecretKey: string;
  isExpired: boolean;
};

export function GatewayApiKeyNameCell({
  name,
  displaySecretKey,
  isExpired,
}: GatewayApiKeyNameCellProps) {
  return (
    <span className="flex min-w-0 flex-col items-start gap-0.5 leading-tight">
      <span className="flex max-w-full min-w-0 items-center gap-1.5">
        <span
          className={clsx("min-w-0 truncate", !name && "font-mono")}
          title={name || displaySecretKey}
        >
          {name || displaySecretKey}
        </span>
        {isExpired ? <Badge color="error" size="md" text="Expired" /> : null}
      </span>
      {name ? (
        <span
          className="text-muted-foreground max-w-full truncate font-mono text-[0.625rem] leading-tight"
          title={displaySecretKey}
        >
          {displaySecretKey}
        </span>
      ) : null}
    </span>
  );
}
