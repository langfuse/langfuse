import {
  CODING_AGENT_ORDER,
  CODING_AGENTS,
} from "../../constants/codingAgents";
import { INTEGRATION_LOGOS } from "../../constants/integrationMarks";
import type { SetupPath } from "../../types";
import type { RowLogo } from "../LogoRow/LogoRow";
import { PathCard } from "../PathCard/PathCard";

const AGENT_LOGOS: RowLogo[] = CODING_AGENT_ORDER.map((id) => ({
  name: CODING_AGENTS[id].name,
  mark: CODING_AGENTS[id].mark,
}));

type PathChoiceProps = {
  onPick: (path: SetupPath) => void;
};

const RULE =
  "border-border h-px w-10 border-t border-dashed md:h-auto md:w-px md:grow md:border-t-0 md:border-l";

/** The setup's first step: two filled cards, the app or the coding agent, with an "or" between them. */
export function PathChoice({ onPick }: PathChoiceProps) {
  return (
    <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
      <PathCard
        title="Trace your app"
        line="See every step your agent or workflow takes. Tool calls, generations, including cost and latency."
        logos={INTEGRATION_LOGOS}
        count="100+ integrations"
        detail="SDKs and frameworks"
        action="Set up tracing"
        onPick={() => onPick("app")}
      />
      <div
        aria-hidden="true"
        className="text-muted-foreground flex items-center justify-center gap-2 md:flex-col md:py-6"
      >
        <span className={RULE} />
        <span className="bg-background grid size-8 shrink-0 place-items-center rounded-full border text-xs font-bold">
          OR
        </span>
        <span className={RULE} />
      </div>
      <PathCard
        title="Trace your coding agent"
        line="See every prompt, tool call and token of your Claude Code, Codex, Cursor, Langdock Code, OpenCode or Pi sessions."
        logos={AGENT_LOGOS}
        count={`${CODING_AGENT_ORDER.length} coding agents`}
        detail="from Claude Code to Pi"
        action="Set up your agent"
        onPick={() => onPick("codingAgent")}
      />
    </div>
  );
}
