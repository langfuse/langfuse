import { createContext, useContext, type ReactNode } from "react";
import { useSession } from "next-auth/react";
import { type AbsoluteTimeRange } from "@langfuse/shared";
import { useCanViewAgents } from "../hooks/useCanViewAgents";
import {
  useAgentNameLookup,
  type AgentNameLookup,
} from "../hooks/useAgentNameLookup";
import { agentNameSnapshotScope } from "../lib/nameSnapshot";

const AgentNamesContext = createContext<AgentNameLookup | null>(null);

/** The table's agent names, or null where the viewer has no agent scope. */
export const useAgentNames = () => useContext(AgentNamesContext);

/** One authorized name lookup for a table's search bar and filter sidebar. */
export function AgentNamesProvider({
  projectId,
  enabled,
  dateRange,
  rangeToken,
  children,
}: {
  projectId: string;
  enabled: boolean;
  dateRange: AbsoluteTimeRange;
  /** Stable native period token for the shared warm-name snapshot. */
  rangeToken: string;
  children: ReactNode;
}) {
  const allowed = useCanViewAgents(projectId);
  const userId = useSession().data?.user?.id;
  const scope =
    enabled && allowed && userId
      ? agentNameSnapshotScope(userId, projectId, rangeToken)
      : null;
  const lookup = useAgentNameLookup({
    projectId,
    scope,
    dateRange,
    confirm: true,
  });
  return (
    <AgentNamesContext.Provider value={scope === null ? null : lookup}>
      {children}
    </AgentNamesContext.Provider>
  );
}
