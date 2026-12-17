import { type RefObject, useEffect, useRef } from "react";
import { useTheme } from "next-themes";

const PITCH = 5.4;
const MAX_PIXEL_RATIO = 2;

function hash(ix: number, iy: number, seed: number) {
  const wave = Math.sin(ix * 127.1 + iy * 311.7 + seed * 74.7) * 43758.5453;
  return wave - Math.floor(wave);
}

function valueNoise(x: number, y: number, seed: number) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const a = hash(ix, iy, seed);
  const b = hash(ix + 1, iy, seed);
  const c = hash(ix, iy + 1, seed);
  const d = hash(ix + 1, iy + 1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

function fractalNoise(x: number, y: number, seed: number, octaves: number) {
  let sum = 0;
  let amplitude = 0.5;
  let frequency = 1;
  let total = 0;
  for (let i = 0; i < octaves; i++) {
    sum +=
      amplitude *
      valueNoise(x * frequency + i * 17.3, y * frequency - i * 9.1, seed);
    total += amplitude;
    amplitude *= 0.5;
    frequency *= 2;
  }
  return sum / total;
}

function smoothstep(from: number, to: number, x: number) {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

type Rect = { x: number; y: number; width: number; height: number };

/** Ink amount 0..1 at a point: a mottle, cut by large pools of nothing, and
 *  lighter behind the calm rect. */
function toneAt(x: number, y: number, calm: Rect) {
  let tone = 0.17 + 0.5 * (fractalNoise(x / 230, y / 230, 295, 3) - 0.5);
  const blotch = fractalNoise(x / 70, y / 70, 42, 3);
  if (blotch > 0.6) tone -= 0.13;
  else if (blotch < 0.4) tone += 0.07;

  const pool = smoothstep(0.54, 0.6, fractalNoise(x / 230, y / 230, 1880, 2));
  const distance = Math.hypot(
    (x - calm.x - calm.width / 2) / (calm.width / 2 + 300),
    (y - calm.y - calm.height / 2) / (calm.height / 2 + 300),
  );
  const away = smoothstep(0, 1, smoothstep(0.15, 1.15, distance));
  return Math.max(0, tone) * (1 - pool) * (0.35 + 0.65 * away);
}

/** Halftone dots on a 45 degree lattice; the dot size carries the tone. */
function drawHalftone(canvas: HTMLCanvasElement, calmElement: Element | null) {
  const bounds = canvas.getBoundingClientRect();
  const ratio = Math.min(MAX_PIXEL_RATIO, window.devicePixelRatio || 1);
  const width = Math.round(bounds.width * ratio);
  const height = Math.round(bounds.height * ratio);
  const context = canvas.getContext("2d");
  if (!context || width === 0 || height === 0) return;
  canvas.width = width;
  canvas.height = height;

  const calmBounds = (calmElement ?? canvas).getBoundingClientRect();
  const calm: Rect = {
    x: calmBounds.left - bounds.left,
    y: calmBounds.top - bounds.top,
    width: calmBounds.width,
    height: calmBounds.height,
  };

  const image = context.createImageData(width, height);
  const step = PITCH * Math.SQRT2;
  const lastU = Math.ceil((bounds.width + bounds.height) / step);
  const firstV = Math.floor(-bounds.height / step) - 1;
  const lastV = Math.ceil(bounds.width / step);

  for (let iu = -1; iu <= lastU; iu++) {
    for (let iv = firstV; iv <= lastV; iv++) {
      const x = ((iu + iv + 1) * step) / 2;
      const y = ((iu - iv) * step) / 2;
      if (
        x < -PITCH ||
        y < -PITCH ||
        x > bounds.width + PITCH ||
        y > bounds.height + PITCH
      ) {
        continue;
      }
      const tone = toneAt(x, y, calm);
      if (tone < 0.012) continue;

      const radius =
        PITCH * 0.564 * Math.sqrt(tone) * (0.7 + 0.6 * hash(iu, iv, 7));
      const reach = radius + 0.5;
      const left = Math.max(0, Math.floor((x - reach) * ratio));
      const right = Math.min(width - 1, Math.ceil((x + reach) * ratio));
      const top = Math.max(0, Math.floor((y - reach) * ratio));
      const bottom = Math.min(height - 1, Math.ceil((y + reach) * ratio));
      for (let py = top; py <= bottom; py++) {
        for (let px = left; px <= right; px++) {
          const cover =
            reach - Math.hypot((px + 0.5) / ratio - x, (py + 0.5) / ratio - y);
          if (cover <= 0) continue;
          const alpha = (py * width + px) * 4 + 3;
          image.data[alpha] = Math.max(
            image.data[alpha] ?? 0,
            Math.min(1, cover) * 255,
          );
        }
      }
    }
  }

  context.putImageData(image, 0, 0);
  context.globalCompositeOperation = "source-in";
  context.fillStyle = getComputedStyle(canvas).color;
  context.fillRect(0, 0, width, height);
}

/** Faint halftone texture that fills its parent, lighter behind `calmRef`. */
export function HomeBackground({
  calmRef,
}: {
  calmRef: RefObject<HTMLElement | null>;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const { resolvedTheme } = useTheme();

  // The canvas is the external system: it is redrawn when its box or the
  // theme's ink colour changes. Observing fires once right away.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const observer = new ResizeObserver(() => {
      drawHalftone(canvas, calmRef.current);
    });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [calmRef, resolvedTheme]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden
      className="text-foreground-tertiary block size-full opacity-12 dark:opacity-6"
    />
  );
}
