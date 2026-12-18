import { existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { type MultiQueryTab } from "@langfuse/shared/dashboards";
import type sharp from "sharp";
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
const BASE_SVG_DPI = 72;
const PRIMARY_FONT_FILE = "IBMPlexSans-Regular.ttf";

let fontconfigReady = false;
let sharpPromise: Promise<typeof sharp> | null = null;

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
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
    existsSync(join(dir, PRIMARY_FONT_FILE)),
  );
  if (!found) {
    throw new Error("Bundled IBM Plex Sans TTF font assets are missing");
  }
  return found;
}

function ensureBundledFontconfig(): void {
  if (fontconfigReady) return;
  if (!process.env.FONTCONFIG_FILE) {
    const fontDir = resolveFontDir();
    const cacheDir = join(tmpdir(), "langfuse-fontconfig-cache");
    const configPath = join(tmpdir(), "langfuse-report-fonts.conf");
    const tmpPath = `${configPath}.${process.pid}.tmp`;
    mkdirSync(cacheDir, { recursive: true });
    const xml = [
      '<?xml version="1.0"?>',
      '<!DOCTYPE fontconfig SYSTEM "urn:fontconfig:fonts.dtd">',
      "<fontconfig>",
      `  <dir>${escapeXml(fontDir)}</dir>`,
      `  <cachedir>${escapeXml(cacheDir)}</cachedir>`,
      "  <alias>",
      "    <family>sans-serif</family>",
      "    <prefer><family>IBM Plex Sans</family></prefer>",
      "  </alias>",
      "</fontconfig>",
    ].join("\n");
    writeFileSync(tmpPath, xml, "utf8");
    renameSync(tmpPath, configPath);
    process.env.FONTCONFIG_FILE = configPath;
  }
  fontconfigReady = true;
}

async function loadSharp(): Promise<typeof sharp> {
  ensureBundledFontconfig();
  if (!sharpPromise) {
    sharpPromise = import("sharp")
      .then((mod) => mod.default)
      .catch((error) => {
        sharpPromise = null;
        throw error;
      });
  }
  return sharpPromise;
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

  const sharp = await loadSharp();
  const safeScale =
    Number.isFinite(scale) && scale > 0 ? scale : DEFAULT_CHART_PNG_SCALE;
  const density = Math.max(1, Math.round(BASE_SVG_DPI * safeScale));

  const { data, info } = await sharp(Buffer.from(svg, "utf8"), { density })
    .png()
    .toBuffer({ resolveWithObject: true });

  return {
    png: data,
    width: info.width / safeScale,
    height: info.height / safeScale,
    pixelWidth: info.width,
    pixelHeight: info.height,
  };
}
