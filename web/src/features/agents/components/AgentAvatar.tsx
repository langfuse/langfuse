import { agentAvatarSrc } from "../marks/agentAvatars";

const SIZES = {
  20: "size-5",
  28: "size-7",
  32: "size-8",
  36: "size-9",
  40: "size-10",
  56: "size-14",
} as const;

/** An agent's gradient avatar, picked from its name; dimmed set in dark mode. */
export function AgentAvatar({
  name,
  size = 20,
}: {
  name: string;
  size?: keyof typeof SIZES;
}) {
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
