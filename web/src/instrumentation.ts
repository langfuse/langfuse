// See: https://vercel.com/docs/observability/otel-overview
export async function register() {
  // This variable is set in the .env file or environment variables
  // Value is true if NEXT_PUBLIC_LANGFUSE_RUN_NEXT_INIT is "true" or undefined
  const isInitLoadingEnabled =
    process.env.NEXT_PUBLIC_LANGFUSE_RUN_NEXT_INIT !== undefined
      ? process.env.NEXT_PUBLIC_LANGFUSE_RUN_NEXT_INIT === "true"
      : true;

  const isNodeRuntime = process.env.NEXT_RUNTIME === "nodejs";

  // Enforce LANGFUSE_REQUIRE_FIPS before any init script connects, also on
  // secondary replicas that skip init and when entrypoint.sh is overridden.
  if (isNodeRuntime) {
    const { assertFipsMode } =
      await import("@langfuse/shared/src/server/ee/fips");
    try {
      assertFipsMode();
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      process.exit(1);
    }
  }

  if (isNodeRuntime && isInitLoadingEnabled) {
    console.log("Running init scripts...");
    await import("./observability.config");
  }

  // Install after dd.init when init runs. Keep the dynamic import so AWS SDK
  // is not loaded before dd-trace wraps it. Install even when init is skipped
  // (secondary replicas set NEXT_PUBLIC_LANGFUSE_RUN_NEXT_INIT=false). On a
  // fatal error, drain in-flight requests before exiting instead of dying
  // abruptly and 5xx-ing them; the drain is imported lazily so its heavy
  // dependencies load only when a fatal actually fires.
  if (isNodeRuntime) {
    // Shared requires dd-trace on the first metric; load it here so replicas
    // that skip init do not pay that synchronous load while serving traffic.
    await import("dd-trace");
    const {
      installProcessErrorHandlers,
      initializeClickhouseAuth,
      initializeClickhouseCompatibility,
    } = await import("@langfuse/shared/src/server");
    installProcessErrorHandlers({
      onFatal: async () => {
        const { drainAndClose } = await import("./utils/shutdown");
        await drainAndClose();
      },
    });
    const { startEventLoopMetrics } = await import("./utils/eventLoopMetrics");
    startEventLoopMetrics();

    // Every replica obtains its ClickHouse credentials before it serves a
    // request, also those that skip init. A wrong token configuration stops
    // startup instead of failing every query, and event-bucket encryption
    // without its key or license stops it instead of writing plaintext.
    const { assertEncryptionConfig } =
      await import("@langfuse/shared/src/server/ee/encryption/policy");
    try {
      assertEncryptionConfig();
      await initializeClickhouseAuth();
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      process.exit(1);
    }

    // After initializeClickhouseAuth: the version probes use its token. Runs on
    // every replica, also those that skip init.
    await initializeClickhouseCompatibility();
  }

  if (isNodeRuntime && isInitLoadingEnabled) {
    await import("./initialize");
  }

  if (isNodeRuntime) {
    const { env } = await import("./env.mjs");
    // `next dev` builds the next.config headers from the live env, so only
    // built servers need the runtime media upload origins added to their CSP.
    if (process.env.NODE_ENV === "production") {
      const { installMediaUploadCspPatch } =
        await import("./features/media/server/installMediaUploadCspPatch");
      installMediaUploadCspPatch({
        routesManifestPath: `${process.cwd()}/.next/routes-manifest.json`,
        endpoint: env.LANGFUSE_S3_MEDIA_UPLOAD_ENDPOINT,
        bucket: env.LANGFUSE_S3_MEDIA_UPLOAD_BUCKET,
        forcePathStyle: env.LANGFUSE_S3_MEDIA_UPLOAD_FORCE_PATH_STYLE,
      });
    }
    if (env.LANGFUSE_OTEL_INGESTION_WORKER_SHADOW_ENABLED === "true") {
      const { preloadOtelIngestionWorkerShadow } =
        await import("./server/otel/otelIngestionWorkerShadow");
      try {
        await preloadOtelIngestionWorkerShadow();
      } catch (error) {
        const { logger } = await import("@langfuse/shared/src/server");
        logger.error(
          "Failed to preload OTel ingestion worker shadow; shadow disabled",
          error,
        );
      }
    }
  }
}
