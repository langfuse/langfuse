import baseConfig from "@repo/oxlint-config";

const eslintJs = {
  name: "eslint-js",
  specifier: "@repo/oxlint-config/eslint-rules",
};

const injectedWritesMessage =
  "The Rust OTEL path writes only through the injected RustOtelWrites, EvalWrites and MediaWrites, so shadow runs and replays can redirect every write. Add the write to those types.";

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
    {
      files: ["src/**/*.ts"],
      jsPlugins: [eslintJs],
      rules: {
        "eslint-js/no-restricted-syntax": [
          "error",
          {
            selector:
              "Literal[value=/^gateway-spend:/], TemplateElement[value.raw=/^gateway-spend:/]",
            message:
              "The gateway-spend: Redis keyspace belongs to the Rust AI gateway. Read spend from ClickHouse.",
          },
          {
            selector:
              "CallExpression[callee.property.name='add'] > ObjectExpression > Property[key.name='repeat']",
            message:
              "Register recurring jobs with scheduleRecurringJob from @langfuse/shared, not Queue.add({ repeat }).",
          },
        ],
      },
    },
    {
      files: ["src/features/otel-ingestion/processRustOtelEvents.ts"],
      jsPlugins: [eslintJs],
      rules: {
        "eslint-js/no-restricted-imports": [
          "error",
          {
            patterns: [
              {
                regex: "(^|/)services/ClickhouseWriter$",
                message: injectedWritesMessage,
              },
              {
                regex: "^@langfuse/shared/src/server$",
                importNamePattern:
                  "^(StorageServiceFactory|uploadMediaForTrace|linkMediaToTraceOrObservation|getQueue)$|Queue$",
                message: injectedWritesMessage,
              },
              {
                regex: "(^|/)(otelWrites|scheduleEvals|resolveExtractedMedia)$",
                importNamePattern: "^production",
                message: injectedWritesMessage,
              },
            ],
          },
        ],
      },
    },
  ],
};
