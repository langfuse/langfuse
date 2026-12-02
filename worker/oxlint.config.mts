import baseConfig from "@repo/oxlint-config";

export default {
  ...baseConfig,
  ignorePatterns: [...baseConfig.ignorePatterns, "**/*test*.*"],
  overrides: [
    ...baseConfig.overrides,
    {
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
