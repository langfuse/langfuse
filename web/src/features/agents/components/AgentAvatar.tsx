import { agentAvatarSrc } from "../marks/agentAvatars";
import { AgentAvatarTurning } from "./AgentAvatarTurning";

const SIZES = {
  20: "size-5",
  28: "size-7",
  32: "size-8",
  36: "size-9",
  40: "size-10",
  56: "size-14",
} as const;

/** The smallest avatar on which the head's turn shows. */
const TURNS_FROM = 36;

/** An agent's gradient avatar, picked from its name; dimmed set in dark mode. Large ones turn to face you on hover. */
export function AgentAvatar({
  name,
  size = 20,
}: {
  name: string;
  size?: keyof typeof SIZES;
}) {
  if (size >= TURNS_FROM)
    return (
      <span className={"flex shrink-0 " + SIZES[size]}>
        <AgentAvatarTurning name={name} />
      </span>
    );
  return (
    <span className={"flex shrink-0 " + SIZES[size]}>
      <img
        src={agentAvatarSrc(name, "light")}
        alt=""
        className="size-full dark:hidden"
      />
      <img
        src={agentAvatarSrc(name, "dark")}
        alt=""
        className="hidden size-full dark:block"
      />
    </span>
  );
}
