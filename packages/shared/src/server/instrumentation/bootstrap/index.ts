/** bootstrap contains instrumentation initializers loaded before sdk.start() that must not reference the server barrel */

// oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
export * from "./ioredisRequestHook";
// oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
export * from "./sdkName";
