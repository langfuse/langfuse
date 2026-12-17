import { useEffect, useId, useRef } from "react";
import { useTheme } from "next-themes";
import { AGENT_EYE, agentEyeMatrices, agentFace } from "../marks/agentAvatars";

/** The avatar drawn in place: its head turns to face you while the link around it is hovered or focused. */
export function AgentAvatarTurning({ name }: { name: string }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, "");
  const { resolvedTheme } = useTheme();
  const face = agentFace(name);
  const [base, centre, edge] =
    face[resolvedTheme === "dark" ? "dark" : "light"];
  const [homeX, homeY] = face.disc;
  const [glowX, glowY] = face.glow;
  const svg = useRef<SVGSVGElement>(null);

  useEffect(() => {
    const node = svg.current;
    if (!node) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const target: Element = node.closest("a") ?? node;
    const disc = node.querySelector("[data-disc]");
    const gradient = node.querySelector("radialGradient");
    const eyes = node.querySelectorAll("[data-eye]");
    let x = homeX;
    let y = homeY;
    let toX = homeX;
    let toY = homeY;
    let frame = 0;
    const step = () => {
      const settled = Math.abs(toX - x) + Math.abs(toY - y) < 0.05;
      x = settled ? toX : x + (toX - x) * 0.24;
      y = settled ? toY : y + (toY - y) * 0.24;
      disc?.setAttribute("cx", x.toFixed(2));
      disc?.setAttribute("cy", y.toFixed(2));
      gradient?.setAttribute("cx", (x + glowX - homeX).toFixed(2));
      gradient?.setAttribute("cy", (y + glowY - homeY).toFixed(2));
      const matrices = agentEyeMatrices([x, y]);
      eyes.forEach((eye, index) =>
        eye.setAttribute("transform", "matrix(" + matrices[index] + ")"),
      );
      frame = settled ? 0 : requestAnimationFrame(step);
    };
    const aim = (nextX: number, nextY: number) => {
      toX = nextX;
      toY = nextY;
      if (!frame) frame = requestAnimationFrame(step);
    };
    const face = () => aim(128, 122);
    const away = () => aim(homeX, homeY);
    target.addEventListener("pointerenter", face);
    target.addEventListener("pointerleave", away);
    target.addEventListener("focusin", face);
    target.addEventListener("focusout", away);
    return () => {
      target.removeEventListener("pointerenter", face);
      target.removeEventListener("pointerleave", away);
      target.removeEventListener("focusin", face);
      target.removeEventListener("focusout", away);
      cancelAnimationFrame(frame);
    };
  }, [homeX, homeY, glowX, glowY]);

  return (
    <svg ref={svg} viewBox="0 0 256 256" className="size-full" aria-hidden>
      <defs>
        <radialGradient
          id={id + "d"}
          gradientUnits="userSpaceOnUse"
          cx={glowX}
          cy={glowY}
          r="128.8"
        >
          <stop offset="0" stopColor={centre} />
          <stop offset="0.8" stopColor={edge} />
          <stop offset="1" stopColor={edge} />
        </radialGradient>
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
          <rect width="256" height="256" fill={base} />
          <circle
            data-disc
            cx={homeX}
            cy={homeY}
            r="112"
            fill={"url(#" + id + "d)"}
            filter={"url(#" + id + "b)"}
          />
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
