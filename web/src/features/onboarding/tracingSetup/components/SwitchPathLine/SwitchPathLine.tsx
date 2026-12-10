import { CodeXml } from "@langfuse/icons";

import {
  CODING_AGENT_ORDER,
  CODING_AGENTS,
} from "../../constants/codingAgents";
import type { SetupPath } from "../../types";
import { ActionPill } from "../ActionPill/ActionPill";

type SwitchPathLineProps = {
  path: SetupPath;
  onSwitchToApp: () => void;
  onSwitchToAgent: () => void;
};

const AGENT_MARKS = CODING_AGENT_ORDER.map((id) => CODING_AGENTS[id].mark);

/** A quiet line under the setup for the other way in, as one pill: the coding agents from the app path, the app from an agent's. */
export function SwitchPathLine({
  path,
  onSwitchToApp,
  onSwitchToAgent,
}: SwitchPathLineProps) {
  return (
    <div className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-2 px-1 text-sm">
      {path === "app" ? (
        <>
          Tracing a coding agent instead?
          <ActionPill
            text="Set up your agent"
            lead={{ marks: AGENT_MARKS }}
            onClick={onSwitchToAgent}
          />
        </>
      ) : (
        <>
          Tracing your own app instead?
          <ActionPill
            text="Set up your app"
            lead={{ icon: CodeXml }}
            onClick={onSwitchToApp}
          />
        </>
      )}
    </div>
  );
}
