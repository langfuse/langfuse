import { type RefObject, useEffect } from "react";
import { agentEyeMatrices } from "../marks/agentAvatars";

type Point = [number, number];

/** Where the disc sits when the head faces you, on the 256 box. */
const FRONT: Point = [128, 122];

/** Turns the avatar drawn in `svg` to face you while the link around it is hovered or focused, and back after; still under reduced motion. */
export function useHeadTurn(
  svg: RefObject<SVGSVGElement | null>,
  [homeX, homeY]: Point,
  [glowX, glowY]: Point,
) {
  useEffect(() => {
    const node = svg.current;
    if (!node) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const target: Element = node.closest("a") ?? node;
    const discs = node.querySelectorAll("[data-disc]");
    const gradients = node.querySelectorAll("radialGradient");
    const eyes = node.querySelectorAll("[data-eye]");
    let x = homeX;
    let y = homeY;
    let toX = homeX;
    let toY = homeY;
    let frame = 0;
    let hovered = false;
    let focused = false;
    const step = () => {
      const settled = Math.abs(toX - x) + Math.abs(toY - y) < 0.05;
      x = settled ? toX : x + (toX - x) * 0.24;
      y = settled ? toY : y + (toY - y) * 0.24;
      discs.forEach((disc) => {
        disc.setAttribute("cx", x.toFixed(2));
        disc.setAttribute("cy", y.toFixed(2));
      });
      gradients.forEach((gradient) => {
        gradient.setAttribute("cx", (x + glowX - homeX).toFixed(2));
        gradient.setAttribute("cy", (y + glowY - homeY).toFixed(2));
      });
      const matrices = agentEyeMatrices([x, y]);
      eyes.forEach((eye, index) =>
        eye.setAttribute("transform", "matrix(" + matrices[index] + ")"),
      );
      frame = settled ? 0 : requestAnimationFrame(step);
    };
    const aim = () => {
      [toX, toY] = hovered || focused ? FRONT : [homeX, homeY];
      if (!frame) frame = requestAnimationFrame(step);
    };
    const hover = (on: boolean) => () => {
      hovered = on;
      aim();
    };
    const focus = (on: boolean) => () => {
      focused = on;
      aim();
    };
    const listeners = [
      ["pointerenter", hover(true)],
      ["pointerleave", hover(false)],
      ["focusin", focus(true)],
      ["focusout", focus(false)],
    ] as const;
    for (const [type, listener] of listeners)
      target.addEventListener(type, listener);
    return () => {
      for (const [type, listener] of listeners)
        target.removeEventListener(type, listener);
      cancelAnimationFrame(frame);
    };
  }, [svg, homeX, homeY, glowX, glowY]);
}
