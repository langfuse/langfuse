// @vitest-environment node

import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const WEB_DIR = path.resolve(import.meta.dirname, "../../..");
const OXLINT_CONFIG_PATH = path.join(WEB_DIR, "oxlint.config.mts");

type OxlintOverride = {
  files?: string[];
  excludeFiles?: string[];
  jsPlugins?: unknown[];
  rules?: Record<string, unknown>;
};

type OxlintConfigShape = {
  overrides?: OxlintOverride[];
};

async function loadShowSuccessToastOverride(): Promise<{
  override: OxlintOverride;
  severity: unknown;
  allow: string[];
}> {
  const loaded = (await import(pathToFileURL(OXLINT_CONFIG_PATH).href)) as {
    default: OxlintConfigShape;
  };
  const override = loaded.default.overrides?.find(
    (entry) => entry.rules?.["@repo/no-show-success-toast"] !== undefined,
  );
  if (!override) {
    throw new Error(
      "@repo/no-show-success-toast override is missing from web/oxlint.config.mts",
    );
  }
  const ruleEntry = override.rules?.["@repo/no-show-success-toast"];
  if (!Array.isArray(ruleEntry)) {
    throw new TypeError(
      "@repo/no-show-success-toast must be configured with options in web/oxlint.config.mts",
    );
  }
  const [severity, options] = ruleEntry as [unknown, { allow?: string[] }];
  return {
    override,
    severity,
    allow: options?.allow ?? [],
  };
}

describe("@repo/no-show-success-toast oxlint config", () => {
  it("enforces the rule on web/src and keeps the allowlist deduplicated and non-stale", async () => {
    const { override, severity, allow } = await loadShowSuccessToastOverride();

    expect(override.files).toContain("src/**/*.{ts,tsx}");
    expect(override.jsPlugins).toContain("@repo/eslint-plugin");
    expect(severity).toBe("error");
    expect(allow.length).toBeGreaterThan(0);
    expect(new Set(allow).size).toBe(allow.length);

    const missingFiles: string[] = [];
    const staleFiles: string[] = [];

    for (const relativePath of allow) {
      const absolutePath = path.join(WEB_DIR, relativePath);
      if (!fs.existsSync(absolutePath)) {
        missingFiles.push(relativePath);
        continue;
      }
      const contents = fs.readFileSync(absolutePath, "utf8");
      if (!contents.includes("showSuccessToast")) {
        staleFiles.push(relativePath);
      }
    }

    expect(missingFiles).toEqual([]);
    expect(staleFiles).toEqual([]);
  });
});
