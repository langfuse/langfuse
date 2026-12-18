// @vitest-environment node

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const WEB_DIR = path.resolve(import.meta.dirname, "../../..");
const OXLINT_CONFIG_PATH = path.join(WEB_DIR, "oxlint.config.mts");

type OxlintRuleEntry = unknown;
type OxlintConfigShape = {
  overrides?: Array<{
    rules?: Record<string, OxlintRuleEntry>;
  }>;
};

type OxlintDiagnostic = {
  filename: string;
  code: string;
  severity: string;
  message: string;
};

async function loadShowSuccessToastRuleConfig(): Promise<{
  severity: unknown;
  allow: string[];
}> {
  const loaded = (await import(pathToFileURL(OXLINT_CONFIG_PATH).href)) as {
    default: OxlintConfigShape;
  };
  const override = loaded.default.overrides?.find(
    (entry) => entry.rules?.["@repo/no-show-success-toast"] !== undefined,
  );
  const ruleEntry = override?.rules?.["@repo/no-show-success-toast"];
  if (!Array.isArray(ruleEntry)) {
    throw new TypeError(
      "@repo/no-show-success-toast must be configured with options in web/oxlint.config.mts",
    );
  }
  const [severity, options] = ruleEntry as [unknown, { allow?: string[] }];
  return {
    severity,
    allow: options?.allow ?? [],
  };
}

describe("@repo/no-show-success-toast oxlint enforcement", () => {
  it("keeps the allowlist deduplicated and free of stale files", async () => {
    const { severity, allow } = await loadShowSuccessToastRuleConfig();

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

  it("rejects disallowed success toasts and passes allowlisted files via oxlint", async () => {
    const { allow } = await loadShowSuccessToastRuleConfig();
    const allowlistedRelativePath = allow[0];
    if (!allowlistedRelativePath) {
      throw new Error(
        "Expected at least one allowlisted showSuccessToast file",
      );
    }

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "oxlint-toast-"));
    try {
      const wrapperConfigPath = path.join(tmpDir, "oxlint.config.mts");
      fs.writeFileSync(
        wrapperConfigPath,
        `export { default } from ${JSON.stringify(OXLINT_CONFIG_PATH)};\n`,
      );

      const disallowedImportFile = path.join(
        tmpDir,
        "src/features/example/DisallowedToast.tsx",
      );
      const disallowedShowToastFile = path.join(
        tmpDir,
        "src/features/example/DisallowedShowToast.tsx",
      );
      const allowlistedMirrorFile = path.join(tmpDir, allowlistedRelativePath);

      fs.mkdirSync(path.dirname(disallowedImportFile), { recursive: true });
      fs.mkdirSync(path.dirname(allowlistedMirrorFile), { recursive: true });

      const sampleSuccessToast = [
        `import { showSuccessToast } from "@/src/features/notifications/showSuccessToast";`,
        `export function trigger() {`,
        `  showSuccessToast({ operation: "organization.delete", title: "Done", description: "" });`,
        `}`,
        "",
      ].join("\n");

      const sampleShowToastSuccess = [
        `import { showToast } from "@/src/features/notifications/showToast";`,
        `export function trigger() {`,
        `  showToast({ type: "SUCCESS", title: "Done", analytics: { operation: "organization.delete" } });`,
        `}`,
        "",
      ].join("\n");

      fs.writeFileSync(disallowedImportFile, sampleSuccessToast);
      fs.writeFileSync(disallowedShowToastFile, sampleShowToastSuccess);
      fs.writeFileSync(allowlistedMirrorFile, sampleSuccessToast);

      const result = spawnSync(
        "pnpm",
        [
          "exec",
          "oxlint",
          "-c",
          wrapperConfigPath,
          "-f",
          "json",
          disallowedImportFile,
          disallowedShowToastFile,
          allowlistedMirrorFile,
        ],
        { cwd: WEB_DIR, encoding: "utf8" },
      );

      expect(result.error).toBeUndefined();
      expect(result.status).toBe(1);

      const parsed = JSON.parse(result.stdout) as {
        diagnostics: OxlintDiagnostic[];
      };
      const ruleDiagnostics = parsed.diagnostics.filter(
        (diagnostic) => diagnostic.code === "@repo(no-show-success-toast)",
      );

      const disallowedImportDiagnostics = ruleDiagnostics.filter((diagnostic) =>
        diagnostic.filename.endsWith(
          "src/features/example/DisallowedToast.tsx",
        ),
      );
      const disallowedShowToastDiagnostics = ruleDiagnostics.filter(
        (diagnostic) =>
          diagnostic.filename.endsWith(
            "src/features/example/DisallowedShowToast.tsx",
          ),
      );
      const allowlistedDiagnostics = ruleDiagnostics.filter((diagnostic) =>
        diagnostic.filename.endsWith(allowlistedRelativePath),
      );

      expect(disallowedImportDiagnostics).toHaveLength(2);
      expect(disallowedImportDiagnostics[0]?.severity).toBe("error");
      expect(disallowedImportDiagnostics[0]?.message).toContain(
        "web/docs/error-feedback.md",
      );
      expect(disallowedShowToastDiagnostics).toHaveLength(1);
      expect(disallowedShowToastDiagnostics[0]?.severity).toBe("error");
      expect(allowlistedDiagnostics).toEqual([]);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
