import {
  extractOtelMedia,
  hasOtelMediaCandidate,
  prepareOtelJson,
  validateOtelJson,
  type EarlyOtelBatch,
  type ValidatedOtelJson,
} from "@langfuse/native";
import {
  recordDistribution,
  recordIncrement,
  type ResourceSpan,
} from "@langfuse/shared/src/server";
import {
  applyIngestionMasking,
  isIngestionMaskingEnabled,
} from "@langfuse/shared/src/server/ee/ingestionMasking";
import { threadCpuMsSince } from "./shadow/threadCpu";

/** Limits synchronous marker scanning so small marker-free inputs avoid a native task and copy. */
const MAX_SYNC_MEDIA_CHECK_BYTES = 128 * 1024;

type PreparedInput =
  | {
      /** Absent when preprocessing is unnecessary; the caller must still parse JSON. */
      batch?: EarlyOtelBatch;
      /** Neither masking nor UTF-8 normalization replaced the caller's bytes. */
      sourceUnchanged: boolean;
      /** Size of the selected JSON before inline media can be replaced. */
      postMaskingBytes: number;
      error?: never;
    }
  | { batch?: never; sourceUnchanged?: never; error: string | undefined };

/**
 * Prepare JSON for ingestion, applying masking and media extraction when enabled.
 * `retainNativeBatch` keeps JSON in Rust for native normalization. Other callers
 * can reuse unchanged download bytes. Masking receives validated JSON bytes.
 */
export async function prepareOtelBatch(params: {
  bytes: Buffer;
  projectId: string;
  orgId?: string;
  propagatedHeaders?: Record<string, string>;
  extractMedia: boolean;
  /** Keep JSON in Rust for native normalization, including media-free input. */
  retainNativeBatch?: boolean;
}): Promise<PreparedInput> {
  const { bytes, extractMedia, retainNativeBatch = false, ...context } = params;
  const startedAt = performance.now();
  let outcome: "native" | "unchanged" | "masking_drop" | "error" = "error";
  let codepath: "inline_check" | "uv_dispatch" | "disabled" = "disabled";
  let originalInput: ValidatedOtelJson | undefined;
  let maskedInput: ValidatedOtelJson | undefined;
  try {
    if (!isIngestionMaskingEnabled()) {
      if (retainNativeBatch) {
        codepath = "uv_dispatch";
        const batch = await measureOtelMainThread(
          "input_handling",
          () => prepareOtelJson(bytes, extractMedia),
          { retain_native_batch: retainNativeBatch.toString() },
        );
        outcome = "native";
        return {
          batch,
          sourceUnchanged: false,
          postMaskingBytes: bytes.byteLength,
        };
      }
      codepath = extractMedia ? "inline_check" : "disabled";
      const inputStartedAt = performance.now();
      const needsExtraction =
        extractMedia &&
        (bytes.length > MAX_SYNC_MEDIA_CHECK_BYTES ||
          hasOtelMediaCandidate(bytes));
      if (needsExtraction) codepath = "uv_dispatch";
      const extraction = needsExtraction ? extractOtelMedia(bytes) : null;
      recordDistribution(
        "langfuse.ingestion.otel.main_thread_duration_ms",
        performance.now() - inputStartedAt,
        {
          phase: "input_handling",
          media_path: "early",
          retain_native_batch: retainNativeBatch.toString(),
        },
      );
      const batch = needsExtraction ? await extraction : null;
      outcome = batch ? "native" : "unchanged";
      return {
        batch: batch ?? undefined,
        sourceUnchanged: !batch,
        postMaskingBytes: bytes.byteLength,
      };
    }
    codepath = "uv_dispatch";
    originalInput = await validateOtelJson(bytes);
    const masking = await applyIngestionMasking(
      {
        ...context,
        data: {
          bytes:
            measureOtelMainThread("native_result", () =>
              originalInput!.normalizedBytes(),
            ) ?? bytes,
          validated: originalInput,
        },
      },
      undefined,
      {
        body: (input) => {
          if (!(input.bytes.buffer instanceof ArrayBuffer)) {
            throw new TypeError(
              "masking body must have an ArrayBuffer backing store",
            );
          }
          return new Uint8Array(
            input.bytes.buffer,
            input.bytes.byteOffset,
            input.bytes.byteLength,
          );
        },
        read: async (response) => {
          const disposal = Promise.allSettled([maskedInput?.dispose()]);
          try {
            const json = await readMaskingResponseBytes(response);
            maskedInput = await validateOtelJson(json);
            return {
              bytes:
                measureOtelMainThread("native_result", () =>
                  maskedInput!.normalizedBytes(),
                ) ?? json,
              validated: maskedInput,
            };
          } finally {
            await disposal.then(([result]) => {
              if (result.status === "rejected") throw result.reason;
            });
          }
        },
      },
    );
    if (!masking.success) {
      outcome = "masking_drop";
      return { error: masking.error };
    }
    // Release the unused input before extraction allocates its result.
    if (masking.data.validated === originalInput) {
      await maskedInput?.dispose();
    } else {
      await originalInput.dispose();
    }
    const postMaskingBytes = masking.data.bytes.byteLength;
    const batch = await masking.data.validated.extract(extractMedia);
    outcome = "native";
    return {
      batch,
      sourceUnchanged: masking.data.bytes === bytes,
      postMaskingBytes,
    };
  } catch (error) {
    outcome = "error";
    throw error;
  } finally {
    await Promise.all([originalInput?.dispose(), maskedInput?.dispose()])
      .catch((error) => {
        outcome = "error";
        return Promise.reject(error);
      })
      .finally(() => {
        const tags = {
          outcome,
          codepath,
          extract_media: extractMedia.toString(),
          retain_native_batch: retainNativeBatch.toString(),
        };
        recordIncrement(
          "langfuse.ingestion.otel.early_media.preparation",
          1,
          tags,
        );
        recordDistribution(
          "langfuse.ingestion.otel.early_media.preparation_duration_ms",
          performance.now() - startedAt,
          tags,
        );
      });
  }
}

/** Parse for TypeScript consumers. The caller owns the returned batch; failures release it. */
export async function parsePreparedOtelBatch(
  prepared: { batch?: EarlyOtelBatch; sourceUnchanged: boolean },
  downloadedBytes: Uint8Array,
  measureShadowCpu = false,
): Promise<{
  resourceSpans: ResourceSpan[];
  batch?: EarlyOtelBatch;
  parseMs?: number;
}> {
  let batch: EarlyOtelBatch | undefined = prepared.batch;
  try {
    let json: Buffer;
    if (!batch || (prepared.sourceUnchanged && batch.mediaCount() === 0)) {
      // Free Rust's duplicate before parsing the unchanged download. An external
      // Buffer would retain that allocation until Node collects it.
      await batch?.dispose();
      batch = undefined;
      json = Buffer.from(
        downloadedBytes.buffer,
        downloadedBytes.byteOffset,
        downloadedBytes.byteLength,
      );
    } else {
      json = measureOtelMainThread("native_result", () =>
        batch!.takeJsonBuffer(),
      );
    }
    return measureOtelMainThread("input_json", () => {
      const start = measureShadowCpu ? process.threadCpuUsage() : undefined;
      const resourceSpans = JSON.parse(json.toString("utf8"));
      return {
        resourceSpans,
        batch,
        parseMs: start && threadCpuMsSince(start),
      };
    });
  } catch (error) {
    await batch?.dispose();
    throw error;
  }
}

// Measure synchronous result handling; awaited native work stays outside.
function measureOtelMainThread<T>(
  phase: string,
  work: () => T,
  additionalTags: Record<string, string> = {},
): T {
  const startedAt = performance.now();
  try {
    return work();
  } finally {
    recordDistribution(
      "langfuse.ingestion.otel.main_thread_duration_ms",
      performance.now() - startedAt,
      { phase, media_path: "early", ...additionalTags },
    );
  }
}

// Match Node's Response.json(): accept up to two leading UTF-8 BOMs and leave
// a third for the JSON parser to reject.
export async function readMaskingResponseBytes(
  response: Response,
): Promise<Buffer> {
  const bytes = Buffer.from(await response.arrayBuffer());
  let offset = 0;
  while (
    offset < 6 &&
    bytes[offset] === 0xef &&
    bytes[offset + 1] === 0xbb &&
    bytes[offset + 2] === 0xbf
  ) {
    offset += 3;
  }
  return offset === 0 ? bytes : bytes.subarray(offset);
}
