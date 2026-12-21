// @vitest-environment node

import fs from "node:fs";
import path from "node:path";

import { applicationToastOperations } from "@/src/features/notifications/toastOperations";

const WEB_SRC_DIR = path.resolve(import.meta.dirname, "../..");
const TOAST_OPERATIONS_FILE = path.resolve(
  import.meta.dirname,
  "toastOperations.ts",
);
const SKIPPED_DIR_NAMES = new Set(["__tests__", "__e2e__", "server"]);
const SKIPPED_PATHS = new Set([
  path.join(WEB_SRC_DIR, "pages", "api"),
  path.join(WEB_SRC_DIR, "app", "api"),
]);
const TEST_OR_STORY_FILE =
  /\.(clienttest|servertest|test|spec|stories|story)\.(ts|tsx)$/;

function readClientSourceCorpus(dir: string, chunks: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIPPED_DIR_NAMES.has(entry.name) || SKIPPED_PATHS.has(fullPath)) {
        continue;
      }
      readClientSourceCorpus(fullPath, chunks);
      continue;
    }
    if (!/\.(ts|tsx)$/.test(entry.name)) continue;
    if (TEST_OR_STORY_FILE.test(entry.name)) continue;
    if (fullPath === TOAST_OPERATIONS_FILE) continue;
    chunks.push(fs.readFileSync(fullPath, "utf8"));
  }
  return chunks;
}

describe("applicationToastOperations", () => {
  it("stays sorted, deduplicated, and free of unused entries", () => {
    const sorted = [...applicationToastOperations].sort();
    expect([...applicationToastOperations]).toEqual(sorted);
    expect(new Set(applicationToastOperations).size).toBe(
      applicationToastOperations.length,
    );

    const corpus = readClientSourceCorpus(WEB_SRC_DIR).join("\n");
    const unused = applicationToastOperations.filter(
      (operation) =>
        !corpus.includes(`"${operation}"`) &&
        !corpus.includes(`'${operation}'`) &&
        !corpus.includes(`\`${operation}\``),
    );

    expect(unused).toEqual([]);
  });
});
