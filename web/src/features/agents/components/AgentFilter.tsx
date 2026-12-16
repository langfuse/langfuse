import { Button } from "@/src/components/design-system/Button/Button";
import { useState, type ReactNode } from "react";
import { useSession } from "next-auth/react";
import { type AbsoluteTimeRange } from "@langfuse/shared";
import { ControlledSelectInput } from "@/src/components/design-system/fields/ControlledSelectInput/ControlledSelectInput";
import { rangeToString } from "@/src/utils/date-range-utils";
import { useCanViewAgents } from "../hooks/useCanViewAgents";
import { useAgentDiscovery } from "../hooks/useAgentDiscovery";
import { useAgentNameConfirmation } from "../hooks/useAgentNameConfirmation";
import { isCappedFacetValue } from "../lib/discovery";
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
  children?: (controls: {
    control: ReactNode;
    observed: Array<{ value: string }>;
  }) => ReactNode;
  fallback?: ReactNode;
};

/** Native single-select scope, with the same authorized discovery as the gallery. */
export function AgentFilter({
  children,
  fallback = null,
  ...props
}: AgentFilterProps) {
  return (
    <AgentFilterAccess
      projectId={props.projectId}
      rangeToken={props.rangeToken ?? rangeToString(props.dateRange)}
      fallback={fallback}
    >
      {(scope) => (
        <AgentFilterOptions key={scope} {...props} scope={scope}>
          {children}
        </AgentFilterOptions>
      )}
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
  children,
}: Pick<
  AgentFilterProps,
  | "projectId"
  | "dateRange"
  | "value"
  | "onValueChange"
  | "requireRun"
  | "onRequireRunChange"
  | "children"
> & { scope: string }) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const discovery = useAgentDiscovery(projectId, scope, dateRange);
  const searchTerm = search.trim().toLocaleLowerCase();
  const candidates = discovery.names.filter((agent) =>
    agent.name.toLocaleLowerCase().includes(searchTerm),
  );
  const confirmations = useAgentNameConfirmation(
    projectId,
    (open || children !== undefined) && !discovery.accessDenied
      ? [
          ...new Map(
            discovery.names
              .filter((agent) => isCappedFacetValue(agent.name))
              .slice(0, 20)
              .concat(
                candidates
                  .filter((agent) => isCappedFacetValue(agent.name))
                  .slice(0, 20),
              )
              .map((agent) => [agent.name, agent]),
          ).values(),
        ]
      : [],
    dateRange,
  );
  const names = new Set<string>();
  for (const agent of discovery.names) {
    if (!isCappedFacetValue(agent.name)) {
      names.add(agent.name);
      continue;
    }
    const confirmation = confirmations.get(agent.name);
    if (confirmation?.status === "success")
      for (const confirmed of confirmation.names) names.add(confirmed.name);
  }
  const confirmationValues = [...confirmations.values()];
  const lookupLimited =
    discovery.capped ||
    confirmationValues.some(
      (result) => result.status === "success" && result.capped,
    );
  const incompleteNames = confirmationValues.some(
    (result) =>
      result.status === "error" ||
      (result.status === "success" && result.partial),
  );
  const loadingNames =
    (discovery.isPending && discovery.names.length === 0) ||
    (names.size === 0 &&
      confirmationValues.some((result) => result.status === "loading"));
  const exactNames = [...names];
  const observed = exactNames
    .filter(
      (name) => encodeURIComponent(name).length <= MAX_AGENT_NAME_QUERY_LENGTH,
    )
    .map((value) => ({ value }));
  const options = exactNames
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
  const retryNames = () => {
    if (discovery.failed) discovery.retry();
    for (const result of confirmationValues)
      if (
        result.status === "error" ||
        (result.status === "success" && result.partial)
      )
        result.retry();
    if (!discovery.failed && !incompleteNames) discovery.refresh();
  };
  const actionLabel = (() => {
    if (lookupLimited && (discovery.failed || incompleteNames))
      return "Retry names · lookup limit reached";
    if (discovery.failed || incompleteNames) return "Retry unavailable names";
    if (lookupLimited) return "Refresh names · lookup limit reached";
    return "Refresh agent names";
  })();
  const emptyMessage = (() => {
    if (discovery.accessDenied) return "Agent names are no longer available.";
    if (lookupLimited)
      return "Name lookup reached its limit. Narrow the period.";
    if (discovery.failed || incompleteNames)
      return "Some agent names could not load.";
    if (searchTerm) return "No matching agents.";
    return "No agents in this period.";
  })();
  const control = (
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
            loadingNames ? { message: "Loading agent names…" } : undefined
          }
          disabled={discovery.accessDenied}
          error={discovery.failed > 0 || incompleteNames}
          emptyMessage={emptyMessage}
          virtualized={options.length > 40}
          dropdownWidth="wide"
          callToActionOption={{
            label: actionLabel,
            position: "last",
            onSelect: retryNames,
          }}
        />
      </div>
      {onRequireRunChange && (
        <Button
          text="Recorded starts"
          variant="outline"
          aria-pressed={requireRun === true}
          disabled={discovery.accessDenied}
          onClick={() => onRequireRunChange(requireRun !== true)}
        />
      )}
    </div>
  );
  return children ? children({ control, observed }) : control;
}
