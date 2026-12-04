import baseConfig from "@repo/oxlint-config";

export default {
  ...baseConfig,
  ignorePatterns: [...baseConfig.ignorePatterns, "**/*test*.*"],
  overrides: [
    ...baseConfig.overrides,
    {
      files: ["**/*"],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            patterns: [
              {
                regex: "^(@langfuse/ee|web)(/|$)",
                message:
                  "worker must not depend on web or @langfuse/ee; shared EE logic for worker lives under @langfuse/shared/src/server/ee/*.",
              },
              {
                regex: "^(\\.\\./)+web/",
                message: "worker must not import from web via relative paths.",
              },
            ],
          },
        ],
      },
    },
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
