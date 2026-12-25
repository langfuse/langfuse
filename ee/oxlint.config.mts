import baseConfig from "@repo/oxlint-config";
import type { OxlintConfig } from "oxlint";

const config: OxlintConfig = {
  ...baseConfig,
  overrides: [
    ...baseConfig.overrides,
    {
      // Public index entrypoints declared in this package's exports map.
      files: ["src/index.ts", "src/sso/index.ts"],
      rules: { "@repo/no-internal-barrel-files": "off" },
    },
    {
      // Flags new uses of the legacy ClickHouse builders and raw SQL entry points.
      files: ["src/**/*.{ts,tsx}"],
      excludeFiles: [
        "**/*.{test,spec,clienttest,servertest,stories,story}.{ts,tsx}",
        "**/{__tests__,__mocks__,tests,test,__stories__,stories}/**",
      ],
      jsPlugins: ["@repo/eslint-plugin"],
      rules: {
        "@repo/no-restricted-clickhouse-imports": "error",
      },
    },
  ],
};

export default config;
