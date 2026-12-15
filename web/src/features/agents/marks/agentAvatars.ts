import { identityOfAgent } from "./agentMarks";

const COLORS = [
  ["#88e2ff", "#3548d0"],
  ["#fee872", "#ee514c"],
  ["#ffa7db", "#6838d9"],
  ["#a3f6ce", "#048780"],
  ["#ffefae", "#ff6871"],
  ["#ff9b47", "#38182d"],
  ["#fff580", "#1a9c92"],
  ["#ffccc3", "#bb207e"],
  ["#d9f471", "#365cc7"],
  ["#92dfff", "#fe7821"],
  ["#ffba98", "#712a88"],
  ["#d1b3ff", "#31925a"],
];

/** Stable theme-aware gradients without storing agent names in image URLs. */
export function agentAvatarSrc(name: string, mode: "light" | "dark") {
  const identity = identityOfAgent(name);
  const [first, last] =
    COLORS[(identity.mark * 8 + identity.color) % COLORS.length];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 56 56"><defs><radialGradient id="a" cx="25%" cy="20%" r="90%"><stop stop-color="${first}"/><stop offset="1" stop-color="${last}"/></radialGradient></defs><circle cx="28" cy="28" r="28" fill="url(#a)"/><circle cx="28" cy="28" r="28" fill="#121522" opacity="${mode === "dark" ? 0.26 : 0}"/></svg>`;
  return "data:image/svg+xml," + encodeURIComponent(svg);
}
