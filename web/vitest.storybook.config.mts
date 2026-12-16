import { join } from "node:path";
import { storybookTest } from "@storybook/addon-vitest/vitest-plugin";
import { playwright } from "@vitest/browser-playwright";
import { defineConfig, mergeConfig } from "vitest/config";
import sharedConfig from "./vitest.shared.mjs";

export default mergeConfig(
  sharedConfig,
  defineConfig({
    test: {
      projects: [
        {
          extends: "./vitest.shared.mts",
          plugins: [
            storybookTest({
              configDir: join(import.meta.dirname, ".storybook"),
              storybookScript: "pnpm run storybook -- --ci --no-open",
            }),
          ],
          test: {
            name: "storybook",
            setupFiles: ["./.storybook/vitest.setup.ts"],
            // One Chromium page runs every file for a worker. Each story iframe
            // revalidates its module graph, and Chromium keeps a shared-memory
            // mapping per 304 until V8 GC. Vitest only collects when free space
            // in /tmp is under VITEST_CHROMIUM_GC_DISK_THRESHOLD_GB (default 4).
            // Those mappings are not files in /tmp, so the default never runs,
            // the page hits Chromium's mapping cap, and its websocket closes.
            // The test-storybook script sets the threshold above any disk so
            // collection runs after every file.
            // https://issues.chromium.org/issues/530892387
            browser: {
              enabled: true,
              provider: playwright(),
              headless: true,
              screenshotFailures: true,
              screenshotDirectory: "./test-results/storybook",
              instances: [{ browser: "chromium" }],
              commands: {
                async resetStorybookPointer({ page }) {
                  /** Page-level pointer movement avoids depending on the test iframe. */
                  await page.mouse.move(-1000, -1000);
                },
              },
            },
          },
        },
      ],
    },
  }),
);
