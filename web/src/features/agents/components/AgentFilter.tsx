import { Button } from "@/src/components/design-system/Button/Button";
import { useState, type ReactNode } from "react";
import { useSession } from "next-auth/react";
import { type AbsoluteTimeRange } from "@langfuse/shared";
import { ControlledSelectInput } from "@/src/components/design-system/fields/ControlledSelectInput/ControlledSelectInput";
import { rangeToString } from "@/src/utils/date-range-utils";
import { useCanViewAgents } from "../hooks/useCanViewAgents";
import {
  AGENT_NAMES_UNAVAILABLE,
  useAgentNameLookup,
} from "../hooks/useAgentNameLookup";
import { agentNameSnapshotScope } from "../lib/nameSnapshot";
import { MAX_AGENT_NAME_QUERY_LENGTH } from "../lib/agentLinks";

type AgentFilterProps = {
  projectId: string;
  dateRange: AbsoluteTimeRange;
  /** Stable native period token for the shared warm-name snapshot. */
  rangeToken?: string;
  value: string | null;
  onValueChange: (name: string | null) => void;
  requireRun?: boolean;
  onRequireRunChange?: (requireRun: boolean) => void;
  fallback?: ReactNode;
};

/** Native single-select scope, with the same authorized discovery as the gallery. */
export function AgentFilter({ fallback = null, ...props }: AgentFilterProps) {
  return (
    <AgentFilterAccess
      projectId={props.projectId}
      rangeToken={props.rangeToken ?? rangeToString(props.dateRange)}
      fallback={fallback}
    >
      {(scope) => <AgentFilterOptions key={scope} {...props} scope={scope} />}
    </AgentFilterAccess>
  );
}

function AgentFilterAccess({
  projectId,
  rangeToken,
  children,
  fallback,
}: {
  projectId: string;
  rangeToken: string;
  children: (scope: string) => ReactNode;
  fallback: ReactNode;
}) {
  const allowed = useCanViewAgents(projectId);
  const session = useSession();
  if (!allowed || !session.data?.user?.id) return fallback;
  const scope = agentNameSnapshotScope(
    session.data.user.id,
    projectId,
    rangeToken,
  );
  return children(scope);
}

function AgentFilterOptions({
  projectId,
  dateRange,
  value,
  onValueChange,
  requireRun,
  onRequireRunChange,
  scope,
}: Pick<
  AgentFilterProps,
  | "projectId"
  | "dateRange"
  | "value"
  | "onValueChange"
  | "requireRun"
  | "onRequireRunChange"
> & { scope: string }) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const searchTerm = search.trim().toLocaleLowerCase();
  const lookup = useAgentNameLookup({
    projectId,
    scope,
    dateRange,
    confirm: open,
    searchTerm,
  });
  const options = lookup.names
    .filter((name) => name.toLocaleLowerCase().includes(searchTerm))
    .map((name) => {
      const option = { value: name, label: name };
      if (encodeURIComponent(name).length > MAX_AGENT_NAME_QUERY_LENGTH)
        return {
          ...option,
          disabled: true as const,
          disabledReason: "This name is too long to preserve in a link.",
        };
      return option;
    });
  const actionLabel = (() => {
    if (lookup.limited && lookup.failed)
      return "Retry names · lookup limit reached";
    if (lookup.failed) return "Retry unavailable names";
    if (lookup.limited) return "Refresh names · lookup limit reached";
    return "Refresh agent names";
  })();
  const emptyMessage = (() => {
    if (lookup.accessDenied) return AGENT_NAMES_UNAVAILABLE;
    if (lookup.limited)
      return "Name lookup reached its limit. Narrow the period.";
    if (lookup.failed) return "Some agent names could not load.";
    if (searchTerm) return "No matching agents.";
    return "No agents in this period.";
  })();
  return (
    <div className="ph-no-capture flex max-w-full flex-wrap items-center gap-2">
      <div className="w-52 max-w-full min-w-0">
        <ControlledSelectInput
          aria-label="Agent"
          noCapture
          value={value ? { value, label: value } : null}
          onValueChange={(option) => onValueChange(option.value)}
          options={options}
          prefix={{ label: "Agent", appearance: "inline" }}
          placeholder="All agents"
          clearAction={
            value
              ? {
                  label: "Clear agent filter",
                  onClear: () => onValueChange(null),
                }
              : undefined
          }
          search={{
            placeholder: "Find an agent",
            value: search,
            onValueChange: setSearch,
          }}
          openState={{ open, onOpenChange: setOpen }}
          loading={
            lookup.loading ? { message: "Loading agent names…" } : undefined
          }
          disabled={lookup.accessDenied}
          error={lookup.failed}
          emptyMessage={emptyMessage}
          virtualized={options.length > 40}
          dropdownWidth="wide"
          callToActionOption={{
            label: actionLabel,
            position: "last",
            onSelect: lookup.retry,
          }}
        />
      </div>
      {onRequireRunChange && (
        <Button
          text="Recorded starts"
          variant="outline"
          aria-pressed={requireRun === true}
          disabled={lookup.accessDenied}
          onClick={() => onRequireRunChange(requireRun !== true)}
        />
      )}
    </div>
  );
}
