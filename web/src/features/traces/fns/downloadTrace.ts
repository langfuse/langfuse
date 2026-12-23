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
): Promise<Response> {
  const response = await fetch(buildTraceDownloadUrl(params), {
    method: "GET",
    credentials: "same-origin",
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

async function readBoundedDownloadText(response: Response): Promise<string> {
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
    assertTraceJsonFitsClipboard(text.length);
    assertTraceJsonFitsClipboard(new Blob([text]).size);
    return text;
  }

  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  while (true) {
    const { done, value } = await reader.read();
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
): Promise<void> {
  if (
    typeof navigator.clipboard?.write === "function" &&
    typeof ClipboardItem !== "undefined"
  ) {
    const writePromise = navigator.clipboard.write([
      new ClipboardItem({
        "text/plain": textPromise.then(
          (text) => new Blob([text], { type: "text/plain" }),
        ),
      }),
    ]);

    return writePromise.then(
      () => undefined,
      async () => {
        const text = await textPromise;
        await copyTextToClipboard(text);
      },
    );
  }

  return textPromise.then((text) => copyTextToClipboard(text));
}

export function copyServerTraceJson(
  params: ServerTraceDownloadParams,
): Promise<void> {
  const textPromise = fetchTraceDownload(params).then((response) =>
    readBoundedDownloadText(response),
  );
  return writeTextToClipboardDuringGesture(textPromise);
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
  const textPromise = Promise.resolve().then(() => {
    const text = legacyTraceExportJson(params);
    assertTraceJsonFitsClipboard(text.length);
    assertTraceJsonFitsClipboard(new Blob([text]).size);
    return text;
  });
  return writeTextToClipboardDuringGesture(textPromise);
}
