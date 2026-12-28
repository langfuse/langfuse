/* eslint-disable @repo/export-rules */
import { stringify } from "@langfuse/shared";

import { TRACE_JSON_CLIPBOARD_MAX_BYTES } from "@/src/features/traces/constants/traceDownloadConfig";
import { copyTextToClipboard } from "@/src/utils/clipboard";

export interface ServerTraceDownloadParams {
  traceId: string;
  projectId: string;
}

function buildTraceDownloadUrl({
  traceId,
  projectId,
}: ServerTraceDownloadParams): string {
  const query = new URLSearchParams({
    projectId,
  });

  return `/api/traces/${encodeURIComponent(traceId)}/download?${query.toString()}`;
}

function hasErrorMessage(value: unknown): value is { message: string } {
  return (
    typeof value === "object" &&
    value !== null &&
    "message" in value &&
    typeof value.message === "string"
  );
}

export interface LegacyTraceDownloadParams {
  trace: {
    id: string;
    [key: string]: unknown;
  };
  observations: unknown[];
  filename?: string;
}

function downloadBlob(params: { blob: Blob; filename: string }) {
  const { blob, filename } = params;
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export const TRACE_JSON_COPY_TOO_LARGE_MESSAGE =
  "Larger than 10 MB. Download JSON instead.";

export const TRACE_JSON_COPY_FAILED_MESSAGE =
  "Couldn't copy. Download JSON instead.";

export class TraceJsonClipboardTooLargeError extends Error {
  readonly byteLength: number;

  constructor(byteLength: number) {
    super("Trace JSON is larger than 10 MB");
    this.name = "TraceJsonClipboardTooLargeError";
    this.byteLength = byteLength;
  }
}

function assertTraceJsonFitsClipboard(byteLength: number) {
  if (byteLength > TRACE_JSON_CLIPBOARD_MAX_BYTES) {
    throw new TraceJsonClipboardTooLargeError(byteLength);
  }
}

function advertisedByteLength(headers: Headers): number | null {
  const raw = headers.get("content-length");
  if (raw === null || raw.trim() === "") return null;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return parsed;
}

async function fetchTraceDownload(
  params: ServerTraceDownloadParams,
  signal?: AbortSignal,
): Promise<Response> {
  const response = await fetch(buildTraceDownloadUrl(params), {
    method: "GET",
    credentials: "same-origin",
    ...(signal ? { signal } : {}),
  });

  if (!response.ok) {
    const errorBody: unknown = await response.json().catch(() => null);
    throw new Error(
      hasErrorMessage(errorBody)
        ? errorBody.message
        : "Failed to download trace JSON",
    );
  }

  return response;
}

function abortedCopyError(signal: AbortSignal): Error {
  if (signal.reason instanceof Error) return signal.reason;
  const error = new Error("The operation was aborted.");
  error.name = "AbortError";
  return error;
}

function throwIfCopyAborted(signal: AbortSignal) {
  if (signal.aborted) throw abortedCopyError(signal);
}

/**
 * A newer copy aborts the previous ClipboardItem promise. The browser then
 * rejects that write instead of committing JSON for a trace the user has
 * already replaced.
 */
let activeTraceJsonCopy: AbortController | null = null;
let traceJsonCopyGeneration = 0;

function startTraceJsonCopy(): { signal: AbortSignal; generation: number } {
  activeTraceJsonCopy?.abort();
  const controller = new AbortController();
  activeTraceJsonCopy = controller;
  traceJsonCopyGeneration += 1;
  return { signal: controller.signal, generation: traceJsonCopyGeneration };
}

function assertCurrentTraceJsonCopy(generation: number, signal: AbortSignal) {
  if (signal.aborted || generation !== traceJsonCopyGeneration) {
    throw abortedCopyError(signal);
  }
}

function withAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(abortedCopyError(signal));
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    function onAbort() {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", onAbort);
      reject(abortedCopyError(signal));
    }
    const finish = (complete: () => void) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", onAbort);
      complete();
    };
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => finish(() => resolve(value)),
      (error: unknown) => finish(() => reject(error)),
    );
  });
}

async function readBoundedDownloadText(
  response: Response,
  signal?: AbortSignal,
): Promise<string> {
  if (signal?.aborted) {
    try {
      await response.body?.cancel();
    } catch {
      // Stopping the download is best-effort; callers see the abort.
    }
    throw abortedCopyError(signal);
  }

  const advertised = advertisedByteLength(response.headers);
  if (advertised !== null && advertised > TRACE_JSON_CLIPBOARD_MAX_BYTES) {
    try {
      await response.body?.cancel();
    } catch {
      // Stopping the download is best-effort; callers see the size error.
    }
    throw new TraceJsonClipboardTooLargeError(advertised);
  }

  const body = response.body;
  if (!body) {
    const text = await response.text();
    if (signal) throwIfCopyAborted(signal);
    assertTraceJsonFitsClipboard(text.length);
    assertTraceJsonFitsClipboard(new Blob([text]).size);
    return text;
  }

  const reader = body.getReader();
  const stopReader = () => {
    reader.cancel().catch(() => {
      // Stopping the download is best-effort; callers see the abort.
    });
  };
  const onAbort = () => stopReader();
  signal?.addEventListener("abort", onAbort, { once: true });

  const chunks: Uint8Array[] = [];
  let received = 0;
  try {
    while (true) {
      if (signal?.aborted) {
        stopReader();
        throw abortedCopyError(signal);
      }
      const { done, value } = await reader.read();
      if (signal?.aborted) {
        stopReader();
        throw abortedCopyError(signal);
      }
      if (done) break;
      if (!value) continue;
      received += value.byteLength;
      if (received > TRACE_JSON_CLIPBOARD_MAX_BYTES) {
        try {
          await reader.cancel();
        } catch {
          // Stopping the download is best-effort; callers see the size error.
        }
        throw new TraceJsonClipboardTooLargeError(received);
      }
      chunks.push(value);
    }
  } finally {
    signal?.removeEventListener("abort", onAbort);
  }

  const merged = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
}

/**
 * Safari only accepts a clipboard write that starts during the click.
 * Pass the still-pending download text in a ClipboardItem so the gesture
 * stays valid until the file arrives.
 */
function writeTextToClipboardDuringGesture(
  textPromise: Promise<string>,
  signal: AbortSignal,
  generation: number,
): Promise<void> {
  const guarded = withAbort(textPromise, signal);
  const blobPromise = guarded.then((text) => {
    assertCurrentTraceJsonCopy(generation, signal);
    return new Blob([text], { type: "text/plain" });
  });

  if (
    typeof navigator.clipboard?.write === "function" &&
    typeof ClipboardItem !== "undefined"
  ) {
    const writePromise = navigator.clipboard.write([
      new ClipboardItem({
        "text/plain": blobPromise,
      }),
    ]);

    return writePromise.then(
      () => {
        assertCurrentTraceJsonCopy(generation, signal);
      },
      async () => {
        if (signal.aborted || generation !== traceJsonCopyGeneration) {
          throw abortedCopyError(signal);
        }
        const text = await guarded;
        assertCurrentTraceJsonCopy(generation, signal);
        await copyTextToClipboard(text, { requireSuccess: true });
        assertCurrentTraceJsonCopy(generation, signal);
      },
    );
  }

  return guarded.then(async (text) => {
    assertCurrentTraceJsonCopy(generation, signal);
    await copyTextToClipboard(text, { requireSuccess: true });
    assertCurrentTraceJsonCopy(generation, signal);
  });
}

export function copyServerTraceJson(
  params: ServerTraceDownloadParams,
): Promise<void> {
  const { signal, generation } = startTraceJsonCopy();
  const textPromise = fetchTraceDownload(params, signal).then((response) =>
    readBoundedDownloadText(response, signal),
  );
  return writeTextToClipboardDuringGesture(textPromise, signal, generation);
}

function legacyTraceExportJson(
  params: Pick<LegacyTraceDownloadParams, "trace" | "observations">,
) {
  // Use the shared stringify helper (not the raw JSON.stringify) so that
  // \uXXXX escapes in string fields (e.g. Japanese ingested with Python
  // ensure_ascii=True) are decoded to real characters, matching the
  // server-side download route in /api/traces/[traceId]/download.
  return stringify(
    { trace: params.trace, observations: params.observations },
    undefined,
    2,
  );
}

export async function downloadServerTraceAsJson(
  params: ServerTraceDownloadParams,
) {
  const { traceId } = params;
  const response = await fetchTraceDownload(params);
  const blob = await response.blob();
  downloadBlob({
    blob,
    filename: `trace-${encodeURIComponent(traceId)}.json`,
  });
}

export function downloadLegacyTraceAsJson(params: LegacyTraceDownloadParams) {
  const { trace, filename } = params;
  downloadBlob({
    blob: new Blob([legacyTraceExportJson(params)], {
      type: "application/json; charset=utf-8",
    }),
    filename: filename || `trace-${trace.id}.json`,
  });
}

export function copyLegacyTraceJson(
  params: Pick<LegacyTraceDownloadParams, "trace" | "observations">,
): Promise<void> {
  const { signal, generation } = startTraceJsonCopy();
  const textPromise = Promise.resolve().then(() => {
    throwIfCopyAborted(signal);
    const text = legacyTraceExportJson(params);
    assertTraceJsonFitsClipboard(text.length);
    assertTraceJsonFitsClipboard(new Blob([text]).size);
    return text;
  });
  return writeTextToClipboardDuringGesture(textPromise, signal, generation);
}
