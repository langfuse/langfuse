import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TRACE_JSON_CLIPBOARD_MAX_BYTES } from "@/src/features/traces/constants/traceDownloadConfig";

import {
  copyLegacyTraceJson,
  copyServerTraceJson,
  downloadLegacyTraceAsJson,
  TraceJsonClipboardTooLargeError,
} from "./downloadTrace";

// jsdom does not implement URL.createObjectURL, so we install our own to
// capture the Blob the download helper builds instead of hitting navigation.
const createObjectURL = vi.fn<(blob: Blob) => string>();
const revokeObjectURL = vi.fn();

let lastBlob: Blob | undefined;

// jsdom's Blob has no text(); read it through FileReader instead.
function readBlobAsText(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
}

// jsdom ships no URL.createObjectURL, so capture whatever is (not) there and
// restore it — Object.assign alone would leak the stub past this file if the
// client project ever ran with a shared context.
const originalCreateObjectURL = URL.createObjectURL;
const originalRevokeObjectURL = URL.revokeObjectURL;

describe("downloadLegacyTraceAsJson", () => {
  beforeEach(() => {
    lastBlob = undefined;
    createObjectURL.mockImplementation((blob: Blob) => {
      lastBlob = blob;
      return "blob:mock";
    });
    Object.assign(URL, { createObjectURL, revokeObjectURL });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  });

  afterEach(() => {
    Object.assign(URL, {
      createObjectURL: originalCreateObjectURL,
      revokeObjectURL: originalRevokeObjectURL,
    });
    vi.restoreAllMocks();
  });

  it("decodes \\uXXXX escapes so non-ASCII content is downloaded as real characters", async () => {
    downloadLegacyTraceAsJson({
      trace: {
        id: "trace-1",
        input: '{"question":"\\u3053\\u3093\\u306b\\u3061\\u306f"}',
      },
      observations: [
        { id: "obs-1", output: "\\u3042\\u308a\\u304c\\u3068\\u3046" },
      ],
    });

    expect(lastBlob).toBeDefined();
    const content = await readBlobAsText(lastBlob!);

    expect(content).toContain("こんにちは");
    expect(content).toContain("ありがとう");
    expect(content).not.toContain("\\u3053");
  });
});

class ClipboardItemStub {
  constructor(readonly items: Record<string, Blob | Promise<Blob>>) {}
}

describe("copy trace JSON", () => {
  const originalClipboard = navigator.clipboard;
  const write = vi.fn(async (items: ClipboardItemStub[]) => {
    const entry = items[0]?.items["text/plain"];
    if (!entry) throw new Error("missing clipboard entry");
    const blob = await entry;
    return readBlobAsText(blob);
  });
  const writeText = vi.fn<(text: string) => Promise<void>>();

  beforeEach(() => {
    write.mockClear();
    writeText.mockReset();
    writeText.mockResolvedValue(undefined);
    vi.stubGlobal("ClipboardItem", ClipboardItemStub);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { write, writeText },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: originalClipboard,
    });
  });

  it("passes the download body to ClipboardItem before the response arrives", async () => {
    let resolveFetch: (response: Response) => void = () => {};
    const fetchMock = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const pending = copyServerTraceJson({
      traceId: "trace-1",
      projectId: "proj-1",
    });

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/traces/trace-1/download?projectId=proj-1",
      expect.objectContaining({
        method: "GET",
        credentials: "same-origin",
        signal: expect.any(AbortSignal),
      }),
    );
    expect(write).toHaveBeenCalledTimes(1);
    const item = write.mock.calls[0]?.[0]?.[0] as ClipboardItemStub;
    expect(item.items["text/plain"]).toBeInstanceOf(Promise);

    resolveFetch(new Response('{"copied":true}', { status: 200 }));
    await pending;

    const blob = await (item.items["text/plain"] as Promise<Blob>);
    expect(await readBlobAsText(blob)).toBe('{"copied":true}');
    expect(writeText).not.toHaveBeenCalled();
  });

  it("copies the same decoded JSON as the legacy download", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await copyLegacyTraceJson({
      trace: {
        id: "trace-1",
        input: '{"question":"\\u3053\\u3093\\u306b\\u3061\\u306f"}',
      },
      observations: [{ output: "\\u3042\\u308a\\u304c\\u3068\\u3046" }],
    });

    expect(fetchMock).not.toHaveBeenCalled();
    const item = write.mock.calls[0]?.[0]?.[0] as ClipboardItemStub;
    const blob = await (item.items["text/plain"] as Promise<Blob>);
    const content = await readBlobAsText(blob);
    expect(content).toContain("こんにちは");
    expect(content).toContain("ありがとう");
    expect(content).not.toContain("\\u3053");
  });

  it("refuses a download larger than 10 MB before it reaches the clipboard", async () => {
    const cancel = vi.fn();
    const text = vi.fn();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        headers: new Headers({
          "content-length": String(TRACE_JSON_CLIPBOARD_MAX_BYTES + 1),
        }),
        body: { cancel },
        text,
        json: async () => null,
      })),
    );

    await expect(
      copyServerTraceJson({ traceId: "trace-1", projectId: "proj-1" }),
    ).rejects.toBeInstanceOf(TraceJsonClipboardTooLargeError);

    expect(cancel).toHaveBeenCalledTimes(1);
    expect(text).not.toHaveBeenCalled();
    expect(writeText).not.toHaveBeenCalled();
  });

  it("stops reading a stream once it passes 10 MB", async () => {
    const cancel = vi.fn();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        headers: new Headers(),
        body: {
          getReader: () => ({
            read: vi.fn().mockResolvedValue({
              done: false,
              value: { byteLength: TRACE_JSON_CLIPBOARD_MAX_BYTES + 1 },
            }),
            cancel,
          }),
        },
        json: async () => null,
      })),
    );

    await expect(
      copyServerTraceJson({ traceId: "trace-1", projectId: "proj-1" }),
    ).rejects.toBeInstanceOf(TraceJsonClipboardTooLargeError);

    expect(cancel).toHaveBeenCalledTimes(1);
    expect(writeText).not.toHaveBeenCalled();
  });

  it("drops an older copy once a newer copy starts", async () => {
    const resolvers: Array<(response: Response) => void> = [];
    const signals: Array<AbortSignal | undefined> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init?: RequestInit) => {
        signals.push(init?.signal ?? undefined);
        return new Promise<Response>((resolve) => {
          resolvers.push(resolve);
        });
      }),
    );

    const first = copyServerTraceJson({
      traceId: "trace-a",
      projectId: "proj-1",
    });
    const firstItem = write.mock.calls[0]?.[0]?.[0] as ClipboardItemStub;
    const firstBlob = firstItem.items["text/plain"] as Promise<Blob>;

    const second = copyServerTraceJson({
      traceId: "trace-b",
      projectId: "proj-1",
    });
    const secondItem = write.mock.calls[1]?.[0]?.[0] as ClipboardItemStub;
    const secondBlob = secondItem.items["text/plain"] as Promise<Blob>;

    expect(signals[0]?.aborted).toBe(true);
    expect(signals[1]?.aborted).toBe(false);

    resolvers[0]?.(new Response('{"id":"a"}', { status: 200 }));
    resolvers[1]?.(new Response('{"id":"b"}', { status: 200 }));

    await expect(firstBlob).rejects.toThrow();
    await expect(first).rejects.toThrow();
    await second;
    expect(await readBlobAsText(await secondBlob)).toBe('{"id":"b"}');
    expect(writeText).not.toHaveBeenCalled();
  });

  it("rejects a plain-text fallback that finishes after a newer copy starts", async () => {
    const resolvers: Array<(response: Response) => void> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            resolvers.push(resolve);
          }),
      ),
    );
    const releaseWriteText: Array<() => void> = [];
    write.mockImplementation(async (items: ClipboardItemStub[]) => {
      const entry = items[0]?.items["text/plain"];
      if (entry instanceof Promise) entry.catch(() => undefined);
      throw new Error("Not allowed");
    });
    writeText.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          releaseWriteText.push(resolve);
        }),
    );

    const first = copyServerTraceJson({
      traceId: "trace-a",
      projectId: "proj-1",
    });
    resolvers[0]?.(new Response('{"id":"a"}', { status: 200 }));
    await vi.waitFor(() => {
      expect(writeText).toHaveBeenCalledTimes(1);
    });

    const second = copyServerTraceJson({
      traceId: "trace-b",
      projectId: "proj-1",
    });
    releaseWriteText[0]?.();
    await expect(first).rejects.toThrow();

    resolvers[1]?.(new Response('{"id":"b"}', { status: 200 }));
    await vi.waitFor(() => {
      expect(writeText).toHaveBeenCalledTimes(2);
    });
    releaseWriteText[1]?.();
    await second;
  });

  it("rejects when the non-secure fallback cannot copy after the download", async () => {
    vi.stubGlobal("ClipboardItem", undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: undefined,
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response('{"id":"trace-1"}', { status: 200 })),
    );
    const execCommand = vi.fn(() => false);
    const previousExecCommand = Object.getOwnPropertyDescriptor(
      document,
      "execCommand",
    );
    Object.defineProperty(document, "execCommand", {
      configurable: true,
      value: execCommand,
    });

    try {
      await expect(
        copyServerTraceJson({ traceId: "trace-1", projectId: "proj-1" }),
      ).rejects.toThrow();
      expect(execCommand).toHaveBeenCalled();
      expect(writeText).not.toHaveBeenCalled();
    } finally {
      if (previousExecCommand) {
        Object.defineProperty(document, "execCommand", previousExecCommand);
      } else {
        Reflect.deleteProperty(document, "execCommand");
      }
    }
  });

  it("surfaces a clipboard denial after the plain-text fallback fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response('{"copied":true}', { status: 200 })),
    );
    write.mockRejectedValueOnce(new Error("Not allowed"));
    writeText.mockRejectedValueOnce(new Error("Not allowed"));

    await expect(
      copyServerTraceJson({ traceId: "trace-1", projectId: "proj-1" }),
    ).rejects.toThrow("Not allowed");
    expect(writeText).toHaveBeenCalledWith('{"copied":true}');
  });
});
