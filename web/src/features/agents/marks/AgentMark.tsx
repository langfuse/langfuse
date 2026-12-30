import { useId } from "react";
import { AGENT_COLORS, AGENT_MARKS, type AgentIdentity } from "./agentMarks";

/** An agent's mark: its shape in its colour. */
export function AgentMark({
  identity,
  size = 16,
  title,
  x,
  y,
}: {
  identity: AgentIdentity;
  size?: 16 | 20 | 24 | 32 | 48;
  title?: string;
  /** Top left corner, when drawn inside another SVG. */
  x?: number;
  y?: number;
}) {
  const filterId = "agent-mark-" + useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const mark = AGENT_MARKS[identity.mark % AGENT_MARKS.length];
  const color = AGENT_COLORS[identity.color % AGENT_COLORS.length];
  return (
    <svg
      viewBox="0 0 96 96"
      x={x}
      y={y}
      width={size}
      height={size}
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      className="shrink-0"
      style={{ color }}
    >
      <defs>
        <filter
          id={filterId}
          x="-20%"
          y="-20%"
          width="140%"
          height="140%"
          colorInterpolationFilters="sRGB"
        >
          <feGaussianBlur stdDeviation="3" />
          <feColorMatrix values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 22 -9" />
        </filter>
      </defs>
      <g
        filter={`url(#${filterId})`}
        fill="currentColor"
        stroke="currentColor"
        strokeLinecap="round"
      >
        <path d={mark.nodes} stroke="none" />
        {mark.links.map((link) => (
          <path
            key={link.d + link.w}
            d={link.d}
            strokeWidth={link.w}
            fill="none"
          />
        ))}
      </g>
    </svg>
  );
}
