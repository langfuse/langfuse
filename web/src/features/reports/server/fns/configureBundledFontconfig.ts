import { existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const PRIMARY_FONT_FILE = "IBMPlexSans-Regular.ttf";
const FONTCONFIG_GLOBAL_KEY = Symbol.for(
  "langfuse.reports.bundledFontconfigConfigured",
);

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function resolveBundledFontDir(): string {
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

/**
 * Registers the bundled IBM Plex Sans TTF faces with fontconfig while
 * preserving any pre-existing `FONTCONFIG_FILE` via `<include>`. Call before
 * librsvg/fontconfig initializes (both at server boot in `instrumentation.ts`
 * and lazily in `renderReportChartPng`).
 */
export function configureBundledFontconfig(): void {
  const globalState = globalThis as Record<PropertyKey, unknown>;
  const configPath = join(tmpdir(), "langfuse-report-fonts.conf");
  const existingConfig = process.env.FONTCONFIG_FILE;

  if (
    (globalState[FONTCONFIG_GLOBAL_KEY] === true ||
      existingConfig === configPath) &&
    existsSync(configPath)
  ) {
    globalState[FONTCONFIG_GLOBAL_KEY] = true;
    return;
  }

  const fontDir = resolveBundledFontDir();
  const cacheDir = join(tmpdir(), "langfuse-fontconfig-cache");
  const tmpPath = `${configPath}.${process.pid}.tmp`;

  mkdirSync(cacheDir, { recursive: true });

  const lines = [
    '<?xml version="1.0"?>',
    '<!DOCTYPE fontconfig SYSTEM "urn:fontconfig:fonts.dtd">',
    "<fontconfig>",
    ...(existingConfig && existingConfig !== configPath
      ? [
          `  <include ignore_missing="yes">${escapeXml(existingConfig)}</include>`,
        ]
      : []),
    `  <dir>${escapeXml(fontDir)}</dir>`,
    `  <cachedir>${escapeXml(cacheDir)}</cachedir>`,
    "  <alias>",
    "    <family>sans-serif</family>",
    "    <prefer><family>IBM Plex Sans</family></prefer>",
    "  </alias>",
    "</fontconfig>",
  ];

  writeFileSync(tmpPath, lines.join("\n"), "utf8");
  renameSync(tmpPath, configPath);
  process.env.FONTCONFIG_FILE = configPath;
  globalState[FONTCONFIG_GLOBAL_KEY] = true;
}
