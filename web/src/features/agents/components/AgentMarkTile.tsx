import { AgentMark } from "../marks/AgentMark";
import { AGENT_COLORS, identityOfAgent } from "../marks/agentMarks";
import { AgentAvatar } from "./AgentAvatar";

const SIZES = {
  sm: { tile: "size-5 rounded-sm", mark: 16, avatar: 20 },
  lg: { tile: "size-8 rounded-md", mark: 20, avatar: 32 },
  xl: { tile: "size-10 rounded-lg", mark: 24, avatar: 40 },
} as const;

/** An agent's avatar; with `kind="mark"`, its mark on a square tinted with its colour. */
export function AgentMarkTile({
  name,
  size = "sm",
  kind = "avatar",
}: {
  name: string;
  size?: keyof typeof SIZES;
  kind?: "avatar" | "mark";
}) {
  if (kind === "avatar")
    return <AgentAvatar name={name} size={SIZES[size].avatar} />;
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
