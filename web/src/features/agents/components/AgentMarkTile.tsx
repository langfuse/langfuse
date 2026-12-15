import { AgentMark } from "../marks/AgentMark";
import { AGENT_COLORS, identityOfAgent } from "../marks/agentMarks";

const SIZES = {
  sm: { tile: "size-5 rounded-sm", mark: 16 },
  lg: { tile: "size-8 rounded-md", mark: 20 },
  xl: { tile: "size-10 rounded-lg", mark: 24 },
} as const;

/** An agent's mark on a square tinted with its colour. */
export function AgentMarkTile({
  name,
  size = "sm",
}: {
  name: string;
  size?: keyof typeof SIZES;
}) {
  const identity = identityOfAgent(name);
  return (
    <span
      className={
        "flex shrink-0 items-center justify-center bg-current/10 dark:bg-current/22 " +
        SIZES[size].tile
      }
      style={{ color: AGENT_COLORS[identity.color % AGENT_COLORS.length] }}
    >
      <AgentMark identity={identity} size={SIZES[size].mark} title="Agent" />
    </span>
  );
}
