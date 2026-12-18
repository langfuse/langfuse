import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { initWasm, Resvg } from "@resvg/resvg-wasm";
import { type MultiQueryTab } from "@langfuse/shared/dashboards";
import { type applyMultiQueryFormulas } from "@/src/features/dashboard-blocks/multi-query/multiQueryFormulas";
import { renderReportChartSvg } from "./renderReportChartSvg";

type MultiQueryChartResult = ReturnType<typeof applyMultiQueryFormulas>;

export type RenderedChartPng = {
  png: Buffer;
  /** Logical chart width before DPI scaling (CSS px / PDF points). */
  width: number;
  /** Logical chart height before DPI scaling (CSS px / PDF points). */
  height: number;
  /** Rasterized PNG width in pixels. */
  pixelWidth: number;
  /** Rasterized PNG height in pixels. */
  pixelHeight: number;
};

const DEFAULT_CHART_PNG_SCALE = 2;
const BUNDLED_FONT_FILES = [
  "IBMPlexSans-Regular.ttf",
  "IBMPlexSans-SemiBold.ttf",
  "IBMPlexSans-Bold.ttf",
] as const;

let resvgInitPromise: Promise<void> | null = null;
let cachedFontBuffers: Uint8Array[] | null = null;

function resolveResvgWasmPath(): string {
  try {
    const req = createRequire(import.meta.url);
    const resolved = req.resolve("@resvg/resvg-wasm/index_bg.wasm");
    if (existsSync(resolved)) return resolved;
  } catch {
    // Fall back to explicit standalone/dev candidate paths below.
  }

  const candidate = [
    join(process.cwd(), "node_modules/@resvg/resvg-wasm/index_bg.wasm"),
    join(process.cwd(), "web/node_modules/@resvg/resvg-wasm/index_bg.wasm"),
  ].find(existsSync);

  if (!candidate) {
    throw new Error("@resvg/resvg-wasm index_bg.wasm binary is missing");
  }
  return candidate;
}

function resolveFontDir(): string {
  const candidates = [
    join(process.cwd(), "src/features/reports/server/assets/fonts"),
    join(process.cwd(), "web/src/features/reports/server/assets/fonts"),
  ];

  try {
    candidates.push(
      join(dirname(fileURLToPath(import.meta.url)), "../assets/fonts"),
    );
  } catch {
    // Bundled server chunks may not have a file:// URL relative to src/.
  }

  const found = candidates.find((dir) =>
    existsSync(join(dir, BUNDLED_FONT_FILES[0])),
  );
  if (!found) {
    throw new Error("Bundled IBM Plex Sans TTF font assets are missing");
  }
  return found;
}

function loadBundledFontBuffers(): Uint8Array[] {
  if (cachedFontBuffers) return cachedFontBuffers;
  const fontDir = resolveFontDir();
  cachedFontBuffers = BUNDLED_FONT_FILES.map(
    (file) => new Uint8Array(readFileSync(join(fontDir, file))),
  );
  return cachedFontBuffers;
}

async function ensureResvgInitialized(): Promise<void> {
  if (!resvgInitPromise) {
    resvgInitPromise = (async () => {
      const wasmBytes = readFileSync(resolveResvgWasmPath());
      await initWasm(wasmBytes);
    })().catch((error) => {
      resvgInitPromise = null;
      throw error;
    });
  }
  await resvgInitPromise;
}

export async function renderReportChartPng({
  title,
  config,
  timeRange,
  result,
  scale = DEFAULT_CHART_PNG_SCALE,
}: {
  title: string;
  config: MultiQueryTab;
  timeRange: { fromTimestamp: string; toTimestamp: string };
  result: MultiQueryChartResult;
  scale?: number;
}): Promise<RenderedChartPng | null> {
  const svg = renderReportChartSvg({
    title,
    config,
    timeRange,
    result,
  });
  if (!svg) return null;

  await ensureResvgInitialized();
  const fontBuffers = loadBundledFontBuffers();
  const safeScale =
    Number.isFinite(scale) && scale > 0 ? scale : DEFAULT_CHART_PNG_SCALE;

  const resvg = new Resvg(svg, {
    fitTo: { mode: "zoom", value: safeScale },
    font: {
      fontBuffers,
      defaultFontFamily: "IBM Plex Sans",
      sansSerifFamily: "IBM Plex Sans",
    },
  });

  try {
    const rendered = resvg.render();
    try {
      const png = Buffer.from(rendered.asPng());
      return {
        png,
        width: rendered.width / safeScale,
        height: rendered.height / safeScale,
        pixelWidth: rendered.width,
        pixelHeight: rendered.height,
      };
    } finally {
      rendered.free();
    }
  } finally {
    resvg.free();
  }
}
