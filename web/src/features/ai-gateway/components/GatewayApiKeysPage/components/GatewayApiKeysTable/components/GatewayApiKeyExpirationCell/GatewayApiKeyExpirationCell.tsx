import { format } from "date-fns";

import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";
import { isApiKeyExpired } from "@/src/features/apiKeys/helpers/isApiKeyExpired";
import { buildLocalIsoDatePresentation } from "@/src/fns/dates/buildLocalIsoDatePresentation.pure";

type GatewayApiKeyExpirationCellProps = {
  expiresAt: Date | null | undefined;
};

export function GatewayApiKeyExpirationCell({
  expiresAt,
}: GatewayApiKeyExpirationCellProps) {
  const preparedDate = buildLocalIsoDatePresentation({ date: expiresAt });
  if (!expiresAt || !preparedDate) {
    return <span className="text-muted-foreground">Never</span>;
  }

  if (isApiKeyExpired(expiresAt)) {
    return (
      <Tooltip label={preparedDate.title}>
        {({ getTriggerProps }) => (
          <span {...getTriggerProps()} tabIndex={0} className="inline-flex">
            <Badge color="error" size="md" text="Expired" title="" />
          </span>
        )}
      </Tooltip>
    );
  }

  return (
    <Tooltip label={preparedDate.title}>
      {({ getTriggerProps }) => (
        <span
          {...getTriggerProps()}
          tabIndex={0}
          className="inline-block whitespace-nowrap"
        >
          {format(expiresAt, "MMM d, yyyy")}
        </span>
      )}
    </Tooltip>
  );
}
