import { identityOfAgent } from "./agentMarks";

const AVATARS = [
  "f01-sky-blue",
  "f02-yellow-red",
  "f03-pink-violet",
  "f04-mint-teal",
  "f05-cream-coral",
  "f06-orange-black",
  "f07-yellow-teal",
  "f08-rose-magenta",
  "f09-lime-blue",
  "f10-sky-orange",
  "f11-peach-plum",
  "f12-lavender-green",
];

/** The picture of an agent's gradient avatar, picked from its name; `dark` is the dimmed set. */
export function agentAvatarSrc(name: string, mode: "light" | "dark") {
  const identity = identityOfAgent(name);
  const file = AVATARS[(identity.mark * 8 + identity.color) % AVATARS.length];
  return "/agent-avatars-preview/" + mode + "/" + file + ".svg";
}
