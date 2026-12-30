import { clsx } from "clsx";

type GatewayApiKeyNameCellProps = {
  /** A key without a name (null or empty) shows its masked key alone. */
  name: string | null | undefined;
  displaySecretKey: string;
};

export function GatewayApiKeyNameCell({
  name,
  displaySecretKey,
}: GatewayApiKeyNameCellProps) {
  return (
    <span className="flex min-w-0 flex-col items-start gap-0.5 leading-tight">
      <span
        className={clsx("max-w-full min-w-0 truncate", !name && "font-mono")}
        title={name || displaySecretKey}
      >
        {name || displaySecretKey}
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
