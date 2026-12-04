import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const repoRoot = resolve(__dirname, "../../../../..");
const sourceRoots = [
  join(repoRoot, "packages/shared/src"),
  join(repoRoot, "web/src"),
  join(repoRoot, "worker/src"),
];

const destructiveBillableEventsPattern =
  /\b(?:DELETE\s+FROM|TRUNCATE\s+TABLE(?:\s+IF\s+EXISTS)?|DROP\s+TABLE(?:\s+IF\s+EXISTS)?|ALTER\s+TABLE\s+billable_events\b[^;]*\bDELETE\b)[^;]*\bbillable_events\b|\bALTER\s+TABLE\s+billable_events\b[^;]*\b(?:DELETE|DROP\s+PARTITION)\b/i;

function collectProductionSourceFiles(directory: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const fullPath = join(directory, entry.name);
    if (entry.isDirectory()) {
      if (
        entry.name === "__tests__" ||
        entry.name === "__mocks__" ||
        entry.name === "__e2e__"
      ) {
        continue;
      }
      results.push(...collectProductionSourceFiles(fullPath));
    } else if (
      /\.[cm]?[jt]sx?$/.test(entry.name) &&
      !/\.(?:test|spec|clienttest|servertest|stories|story)\.[cm]?[jt]sx?$/.test(
        entry.name,
      )
    ) {
      results.push(fullPath);
    }
  }
  return results;
}

describe("billable_events append-only ledger invariant", () => {
  it("never appears in delete, truncate, or drop statements across production code", () => {
    const violations: string[] = [];

    for (const root of sourceRoots) {
      for (const filePath of collectProductionSourceFiles(root)) {
        const contents = readFileSync(filePath, "utf8");
        if (!contents.includes("billable_events")) continue;
        if (destructiveBillableEventsPattern.test(contents)) {
          violations.push(filePath.slice(repoRoot.length + 1));
        }
      }
    }

    expect(
      violations,
      "billable_events is an append-only billing ledger and must stay out of every delete, retention, and cleaner path",
    ).toEqual([]);
  });
});
