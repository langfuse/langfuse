import { useId, useRef } from "react";
import { useHeadTurn } from "../hooks/useHeadTurn";
import { AGENT_EYE, agentEyeMatrices, agentFace } from "../marks/agentAvatars";

const MODES = [
  { mode: "light", shown: "dark:hidden" },
  { mode: "dark", shown: "hidden dark:block" },
] as const;

/** The avatar drawn in place: its head turns to face you while the link around it is hovered or focused. */
export function AgentAvatarTurning({ name }: { name: string }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, "");
  const face = agentFace(name);
  const svg = useRef<SVGSVGElement>(null);
  useHeadTurn(svg, face.disc, face.glow);

  return (
    <svg ref={svg} viewBox="0 0 256 256" className="size-full" aria-hidden>
      <defs>
        {MODES.map(({ mode }) => (
          <radialGradient
            key={mode}
            id={id + mode}
            gradientUnits="userSpaceOnUse"
            cx={face.glow[0]}
            cy={face.glow[1]}
            r="128.8"
          >
            <stop offset="0" stopColor={face[mode][1]} />
            <stop offset="0.8" stopColor={face[mode][2]} />
            <stop offset="1" stopColor={face[mode][2]} />
          </radialGradient>
        ))}
        <filter
          id={id + "b"}
          filterUnits="userSpaceOnUse"
          x="-128"
          y="-128"
          width="512"
          height="512"
        >
          <feGaussianBlur stdDeviation="20" />
        </filter>
        <filter
          id={id + "f"}
          filterUnits="userSpaceOnUse"
          x="0"
          y="0"
          width="256"
          height="256"
          colorInterpolationFilters="sRGB"
        >
          <feTurbulence
            type="fractalNoise"
            baseFrequency="1.1"
            numOctaves="2"
            seed={21 + face.index}
            result="noise"
          />
          <feColorMatrix
            in="noise"
            type="matrix"
            values="1 0 0 0 0  1 0 0 0 0  1 0 0 0 0  0 0 0 0 1"
            result="grain"
          />
          <feComposite
            in="SourceGraphic"
            in2="grain"
            operator="arithmetic"
            k1="0"
            k2="1"
            k3="0.22"
            k4="-0.11"
          />
        </filter>
        <clipPath id={id + "c"}>
          <circle cx="128" cy="128" r="128" />
        </clipPath>
      </defs>
      <g clipPath={"url(#" + id + "c)"}>
        <g filter={"url(#" + id + "f)"}>
          {MODES.map(({ mode, shown }) => (
            <g key={mode} className={shown}>
              <rect width="256" height="256" fill={face[mode][0]} />
              <circle
                data-disc
                cx={face.disc[0]}
                cy={face.disc[1]}
                r="112"
                fill={"url(#" + id + mode + ")"}
                filter={"url(#" + id + "b)"}
              />
            </g>
          ))}
        </g>
        {agentEyeMatrices(face.disc).map((matrix, index) => (
          <ellipse
            key={index}
            data-eye
            rx={AGENT_EYE.rx}
            ry={AGENT_EYE.ry}
            fill="#fff"
            transform={"matrix(" + matrix + ")"}
          />
        ))}
      </g>
    </svg>
  );
}
