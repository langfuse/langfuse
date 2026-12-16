/* eslint-disable @typescript-eslint/no-use-before-define */
import { upsertDefaultModelPrices } from "./scripts/upsertDefaultModelPrices";
import { upsertLangfuseDashboards } from "./scripts/upsertLangfuseDashboards";
import { hello, initTelemetry } from "@langfuse/native";
import {
  initializeClickhouseAuth,
  initializeClickhouseCompatibility,
  logger,
  recordIncrement,
} from "@langfuse/shared/src/server";
import { initializeEventByteAccounting } from "./services/ClickhouseWriter/eventByteAccounting";
import { env, v4WritesToEventsTable } from "./env";
import { assertEncryptionConfig } from "@langfuse/shared/src/server/ee/encryption/policy";
import { waitForSchemaMigrations } from "./utils/waitForSchemaMigrations";

/**
 * Prepares the worker before it consumes queues. Returns the function that
 * frees the worker port for the worker's own server.
 */
export const initializeWorker = async (): Promise<() => Promise<void>> => {
  // Stop instead of writing plaintext when encryption is on without its key or license.
  assertEncryptionConfig();
  initializeNativeAddon();

  await initializeClickhouseAuth();
  const closeStartupProbeServer = await waitForSchemaMigrations();
  await initializeClickhouseCompatibility();
  if (v4WritesToEventsTable(env)) {
    await initializeEventByteAccounting();
  }

  await Promise.all([upsertDefaultModelPrices(), upsertLangfuseDashboards()]);
  return closeStartupProbeServer;
};

// Two separate success signals. The addon must load and run, or the build is
// broken: hello() is deliberately unguarded and stops the worker. Whether the
// addon's own telemetry could be set up is an operational concern that must
// not keep the worker from processing jobs, so that failure is reported
// through the Node side's logger and metrics instead (the addon records its
// own metrics and logs once initialised; see packages/native/README.md).
const initializeNativeAddon = (): void => {
  try {
    initTelemetry();
  } catch (error) {
    logger.error("Native telemetry initialisation failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    recordIncrement("langfuse.native.telemetry_init_failed");
  }
  hello("startup");
};
