import { Button } from "@/src/components/design-system/Button/Button";
import { CODING_AGENT_ICONS } from "../../constants/codingAgentIcons";
import {
  CODING_AGENT_ORDER,
  CODING_AGENTS,
} from "../../constants/codingAgents";
import type { CodingAgent } from "../../types";

type AgentChipsProps = {
  /** The picked agent, pressed. */
  agent: CodingAgent;
  label: string;
  onPick: (agent: CodingAgent) => void;
  /** A last chip to every other coding agent, on langfuse.com. */
  more?: { href: string; onAfterClick: () => void };
};

/** The coding agents as the design system's pressable outline buttons, each with its mark. */
export function AgentChips({ agent, label, onPick, more }: AgentChipsProps) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1.5">
      {CODING_AGENT_ORDER.map((id) => (
        <Button
          key={id}
          text={CODING_AGENTS[id].name}
          icon={CODING_AGENT_ICONS[id]}
          variant="outline"
          size="sm"
          aria-pressed={id === agent}
          onClick={() => onPick(id)}
        />
      ))}
      {more ? (
        <Button
          text="More agents"
          variant="ghost"
          size="sm"
          href={more.href}
          onAnalyticsEvent={more.onAfterClick}
        />
      ) : null}
    </div>
  );
}
