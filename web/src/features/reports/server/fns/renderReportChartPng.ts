import { type MultiQueryTab } from "@langfuse/shared/dashboards";
import type sharp from "sharp";
import { type applyMultiQueryFormulas } from "@/src/features/dashboard-blocks/multi-query/multiQueryFormulas";
import { configureBundledFontconfig } from "./configureBundledFontconfig";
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

let sharpPromise: Promise<typeof sharp> | null = null;

async function loadSharp(): Promise<typeof sharp> {
  configureBundledFontconfig();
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

  const sharpFn = await loadSharp();
  const safeScale =
    Number.isFinite(scale) && scale > 0 ? scale : DEFAULT_CHART_PNG_SCALE;
  const density = Math.max(1, Math.round(BASE_SVG_DPI * safeScale));

  const { data, info } = await sharpFn(Buffer.from(svg, "utf8"), { density })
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
