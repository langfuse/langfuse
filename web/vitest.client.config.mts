import { mergeConfig } from "vitest/config";
import sharedConfig from "./vitest.shared.mjs";

export default mergeConfig(sharedConfig, {
  test: {
    projects: [
      {
        extends: "./vitest.shared.mts",
        test: {
          name: "client",
          include: [
            "src/**/*.clienttest.{ts,tsx}",
            ".storybook/docs/**/*.test.{ts,tsx}",
          ],
          exclude: ["**/node_modules/**", "**/.next/**", "**/dist/**"],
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
      },
    ],
  },
});
