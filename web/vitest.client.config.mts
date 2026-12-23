import { readFileSync } from "node:fs";
import { join } from "node:path";
import { mergeConfig } from "vitest/config";
import sharedConfig from "./vitest.shared.mjs";

// Filtered runs use Vitest for every client file, including both Bun suites.
const bunClientTests =
  process.env.VITEST_SKIP_BUN_TESTS === "1"
    ? ["node", "jsdom"].flatMap((environment) =>
        readFileSync(
          join(import.meta.dirname, `bun-${environment}-tests.txt`),
          "utf8",
        )
          .trimEnd()
          .split(/\r?\n/),
      )
    : [];

export default mergeConfig(sharedConfig, {
  test: {
    name: "client",
    include: [
      "src/**/*.clienttest.{ts,tsx}",
      "src/**/*.unit.test.ts",
      ".storybook/docs/**/*.test.{ts,tsx}",
    ],
    exclude: [
      "**/node_modules/**",
      "**/.next/**",
      "**/dist/**",
      "src/__tests__/server/unit/**",
      ...bunClientTests,
    ],
    environment: "jsdom",
    // Let jsdom supply browser storage instead of Node's Web Storage globals.
    execArgv: ["--no-experimental-webstorage"],
    setupFiles: [
      "@testing-library/jest-dom/vitest",
      "./src/__tests__/flush-focus-scope-timers.ts",
    ],
    server: {
      deps: {
        // Vitest inlines linked workspace packages, which would run each
        // generated icon barrel's thousands of modules through Vite in
        // every test file that renders an icon. Node loads them faster.
        external: [/\/packages\/icons\/dist\//],
      },
    },
  },
});
