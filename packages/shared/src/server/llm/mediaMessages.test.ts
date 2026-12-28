import { beforeEach, describe, expect, it, vi } from "vitest";
import { LangfuseNotFoundError } from "../../errors/NotFoundError";
import { InvalidRequestError } from "../../errors/InvalidRequestError";
import { ServiceUnavailableError } from "../../errors/ServiceUnavailableError";
import { classifyEvaluatorLlmError } from "../evals/classifyEvaluatorLlmError";
import { OutboundUrlValidationError } from "../outbound-url/parse";

const mediaStorageMocks = vi.hoisted(() => ({
  findUnique: vi.fn(),
  getSignedUrl: vi.fn(),
  downloadBytes: vi.fn(),
}));

vi.mock("../../db", () => ({
  prisma: { media: { findUnique: mediaStorageMocks.findUnique } },
}));
vi.mock("../ee/externalMediaStorage/client", () => ({
  createExternalMediaObjectResolver: () => vi.fn(),
}));
vi.mock("../s3", () => ({
  getS3MediaStorageClient: () => ({
    canOverrideResponseHeaders: true,
    getSignedUrl: mediaStorageMocks.getSignedUrl,
    downloadBytes: mediaStorageMocks.downloadBytes,
  }),
}));

import {
  compileLangfuseMediaMessages,
  normalizeEvaluatorMediaType,
  resolveEvaluatorMediaTransport,
  resolveProjectMedia,
} from "./mediaMessages";
import {
  ChatMessageRole,
  ChatMessageType,
  LLMAdapter,
  type ChatMessage,
} from "./types";

const imageRef = "@@@langfuseMedia:type=image/jpeg|id=image-1|source=base64@@@";
const secondImageRef =
  "@@@langfuseMedia:type=image/png|id=image-2|source=base64@@@";
const unknownRef =
  "@@@langfuseMedia:type=application/zip|id=archive-1|source=base64@@@";
const fieldSizeLimitRef =
  "@@@langfuseMedia:type=text/plain|id=oversized-field|source=field_size_limit@@@";

const userMessage = (content: string) => ({
  type: ChatMessageType.User as const,
  role: ChatMessageRole.User as const,
  content,
});

const resolveMedia = vi.fn(async ({ mediaId }: { mediaId: string }) => ({
  url: `https://signed.example/${mediaId}?signature=secret`,
  mediaType: mediaId === "image-1" ? "image/jpeg" : "image/png",
  contentLength: 3,
}));

beforeEach(() => vi.clearAllMocks());

describe("compileLangfuseMediaMessages", () => {
  const uri = "s3://media-bucket/prefix/cat.PNG";
  const signedUrl = "https://media.example/cat.png?signature=secret";
  const externalParams = {
    projectId: "project-1",
    messages: [userMessage(uri)],
    adapter: LLMAdapter.OpenAI,
    transport: "url" as const,
  };

  it("expands mixed external and managed references in order and traces their original references", async () => {
    const resolveExternalMedia = vi.fn(
      async ({ uri: candidate }: { uri: string }) =>
        candidate === uri
          ? { url: signedUrl, contentLength: 3, downloadBytes: vi.fn() }
          : null,
    );
    const prefix = '{"photo":"';
    const between = '","other":"s3://other/other.png"} then ';
    const suffix = ".";
    const input = prefix + uri + between + imageRef + suffix;
    const result = await compileLangfuseMediaMessages({
      ...externalParams,
      messages: [userMessage(input)],
      resolveExternalMedia,
      resolveMedia,
    });
    const expectedParts = (external: URL | string, managed: URL | string) => [
      { type: "text", text: prefix },
      { type: "file", data: external, mediaType: "image/png" },
      { type: "text", text: between },
      { type: "file", data: managed, mediaType: "image/jpeg" },
      { type: "text", text: suffix },
    ];
    expect(result.providerMessages[0].content).toEqual(
      expectedParts(
        new URL(signedUrl),
        new URL("https://signed.example/image-1?signature=secret"),
      ),
    );
    expect(result.traceMessages[0].content).toEqual([
      { type: "text", text: prefix + uri + between },
      { type: "file", data: imageRef, mediaType: "image/jpeg" },
      { type: "text", text: suffix },
    ]);
  });

  it("preserves a managed media reference immediately after an S3 URI", async () => {
    const result = await compileLangfuseMediaMessages({
      ...externalParams,
      messages: [userMessage(uri + imageRef)],
      resolveExternalMedia: async () => ({
        url: signedUrl,
        contentLength: 3,
        downloadBytes: vi.fn(),
      }),
      resolveMedia,
    });
    expect(result.providerMessages[0].content).toEqual([
      { type: "file", data: new URL(signedUrl), mediaType: "image/png" },
      { type: "file", data: expect.any(URL), mediaType: "image/jpeg" },
    ]);
  });

  it("keeps unresolved paths as a single text message and only looks up supported extensions", async () => {
    const input = `See (${uri}), s3://media-bucket/a.zip or s3://media-bucket/doc.`;
    const resolveExternalMedia = vi.fn().mockResolvedValue(null);
    const result = await compileLangfuseMediaMessages({
      ...externalParams,
      messages: [userMessage(input)],
      resolveExternalMedia,
    });
    expect(resolveExternalMedia).toHaveBeenCalledExactlyOnceWith({
      uri,
      ttlSeconds: 120,
    });
    expect(result.providerMessages[0].content).toBe(input);
    expect(result.traceMessages[0].content).toBe(input);
  });

  it.each([
    ["disabled", LLMAdapter.OpenAI],
    ["url", LLMAdapter.Bedrock],
  ] as const)(
    "keeps external references as text in %s mode with %s",
    async (transport, adapter) => {
      const resolveExternalMedia = vi.fn();
      const result = await compileLangfuseMediaMessages({
        ...externalParams,
        transport,
        adapter,
        resolveExternalMedia,
      });
      expect(result.providerMessages[0].content).toBe(uri);
      expect(resolveExternalMedia).not.toHaveBeenCalled();
    },
  );

  it("uses the configured storage client for inline bytes and checks declared and actual sizes", async () => {
    const bytes = new Uint8Array([1, 2, 3]);
    const downloadBytes = vi.fn(async () => bytes);
    const compile = (
      contentLength: number | undefined,
      maxInlineMediaBytes: number,
    ) =>
      compileLangfuseMediaMessages({
        ...externalParams,
        transport: "inline",
        maxInlineMediaBytes,
        resolveExternalMedia: async () => ({
          url: signedUrl,
          contentLength,
          downloadBytes,
        }),
      });
    await expect(compile(3, 2)).rejects.toMatchObject({
      code: "invalid-request",
    });
    await expect(compile(undefined, 2)).rejects.toMatchObject({
      code: "invalid-request",
    });
    expect(downloadBytes).not.toHaveBeenCalled();
    await expect(compile(1, 2)).rejects.toMatchObject({
      code: "invalid-request",
    });
    const result = await compile(3, 3);
    expect(result.providerMessages[0].content).toEqual([
      { type: "file", mediaType: "image/png", data: bytes },
    ]);
    expect(result.traceMessages[0].content).toBe(uri);
  });

  it.each([
    [new LangfuseNotFoundError("missing"), "media-not-found"],
    [new InvalidRequestError("storage error details"), "invalid-request"],
  ])(
    "reports storage errors from an authorized reference",
    async (error, code) => {
      await expect(
        compileLangfuseMediaMessages({
          ...externalParams,
          resolveExternalMedia: vi.fn().mockRejectedValue(error),
        }),
      ).rejects.toMatchObject({ name: "LLMValidationError", code });
    },
  );

  it.each([
    [
      "a wrapped 403",
      new Error("Failed to read S3 object metadata", {
        cause: { $metadata: { httpStatusCode: 403 } },
      }),
    ],
    [
      "a wrapped byte limit error",
      new Error("Failed to download bytes from S3", {
        cause: new InvalidRequestError(
          "Storage object exceeds the download byte limit",
        ),
      }),
    ],
    [
      "a wrapped blocked endpoint",
      new Error("Failed to download bytes from S3", {
        cause: new OutboundUrlValidationError("blocked-ip", "blocked"),
      }),
    ],
  ])("maps %s to a terminal invalid-request error", async (_name, error) => {
    await expect(
      compileLangfuseMediaMessages({
        ...externalParams,
        resolveExternalMedia: vi.fn().mockRejectedValue(error),
      }),
    ).rejects.toMatchObject({
      name: "LLMValidationError",
      code: "invalid-request",
    });
  });

  it.each([
    new OutboundUrlValidationError(
      "dns-lookup-failed",
      "DNS lookup failed for storage.example",
    ),
    Object.assign(new Error("Storage request timed out"), {
      name: "TimeoutError",
    }),
  ])(
    "does not classify storage failures as LLM failures: $message",
    async (cause) => {
      const error = new Error("Failed to read S3 object metadata", { cause });
      const result = compileLangfuseMediaMessages({
        ...externalParams,
        resolveExternalMedia: vi.fn().mockRejectedValue(error),
      });
      await expect(result).rejects.toBeInstanceOf(Error);
      await expect(result.catch(classifyEvaluatorLlmError)).resolves.toBeNull();
    },
  );

  it("rethrows transient storage errors so the job can be retried", async () => {
    const error = new ServiceUnavailableError("dns blip");
    await expect(
      compileLangfuseMediaMessages({
        ...externalParams,
        resolveExternalMedia: vi.fn().mockRejectedValue(error),
      }),
    ).rejects.toBe(error);
  });

  it.each([
    [
      "STS throttling HTTP 400",
      new Error("Failed to read S3 object metadata", {
        cause: { name: "Throttling", $metadata: { httpStatusCode: 400 } },
      }),
    ],
    [
      "S3 SlowDown HTTP 400",
      new Error("Failed to read S3 object metadata", {
        cause: { Code: "SlowDown", $metadata: { httpStatusCode: 400 } },
      }),
    ],
    [
      "SDK retryable HTTP 400",
      new Error("Failed to read S3 object metadata", {
        cause: {
          $retryable: { throttling: true },
          $metadata: { httpStatusCode: 400 },
        },
      }),
    ],
  ])("rethrows %s so the job can be retried", async (_name, error) => {
    await expect(
      compileLangfuseMediaMessages({
        ...externalParams,
        resolveExternalMedia: vi.fn().mockRejectedValue(error),
      }),
    ).rejects.toBe(error);
  });

  it("preserves parentheses inside S3 keys without swallowing adjacent URIs", async () => {
    const first = "s3://media-bucket/prefix/photo(1).png";
    const second = "s3://media-bucket/prefix/photo(2).png";
    const secondSignedUrl = "https://media.example/photo2.png?signature=secret";
    const resolveExternalMedia = vi.fn(
      async ({ uri: candidate }: { uri: string }) => {
        if (candidate === first) {
          return { url: signedUrl, contentLength: 3, downloadBytes: vi.fn() };
        }
        if (candidate === second) {
          return {
            url: secondSignedUrl,
            contentLength: 3,
            downloadBytes: vi.fn(),
          };
        }
        return null;
      },
    );
    const result = await compileLangfuseMediaMessages({
      ...externalParams,
      messages: [userMessage(`See (${first})(${second}).`)],
      resolveExternalMedia,
    });
    expect(resolveExternalMedia.mock.calls).toEqual([
      [{ uri: first, ttlSeconds: 120 }],
      [{ uri: second, ttlSeconds: 120 }],
    ]);
    expect(result.providerMessages[0].content).toEqual([
      { type: "text", text: "See (" },
      { type: "file", data: new URL(signedUrl), mediaType: "image/png" },
      { type: "text", text: ")(" },
      { type: "file", data: new URL(secondSignedUrl), mediaType: "image/png" },
      { type: "text", text: ")." },
    ]);
  });

  it("does not split s3:// inside a larger URL", async () => {
    const input =
      "https://console.example/s3?uri=s3://media-bucket/prefix/cat.png";
    const resolveExternalMedia = vi.fn();
    const result = await compileLangfuseMediaMessages({
      ...externalParams,
      messages: [userMessage(input)],
      resolveExternalMedia,
    });
    expect(resolveExternalMedia).not.toHaveBeenCalled();
    expect(result.providerMessages[0].content).toBe(input);
  });

  it("splits embedded and multiple supported references into ordered file parts", async () => {
    const original = [
      userMessage(`before ${imageRef} middle ${secondImageRef} after`),
    ];

    const result = await compileLangfuseMediaMessages({
      projectId: "project-1",
      messages: original,
      adapter: LLMAdapter.OpenAI,
      transport: "url",
      resolveMedia,
    });

    expect(result.providerMessages).toEqual([
      {
        role: "user",
        content: [
          { type: "text", text: "before " },
          {
            type: "file",
            data: new URL("https://signed.example/image-1?signature=secret"),
            mediaType: "image/jpeg",
          },
          { type: "text", text: " middle " },
          {
            type: "file",
            data: new URL("https://signed.example/image-2?signature=secret"),
            mediaType: "image/png",
          },
          { type: "text", text: " after" },
        ],
      },
    ]);
    expect(result.traceMessages).toEqual([
      {
        role: "user",
        content: [
          { type: "text", text: "before " },
          {
            type: "file",
            data: imageRef,
            mediaType: "image/jpeg",
          },
          { type: "text", text: " middle " },
          {
            type: "file",
            data: secondImageRef,
            mediaType: "image/png",
          },
          { type: "text", text: " after" },
        ],
      },
    ]);
    expect(original[0].content).toContain(imageRef);
  });

  it("resolves media references in the same message concurrently", async () => {
    let releaseFirst!: () => void;
    const firstResolution = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const parallelResolveMedia = vi.fn(
      async ({ mediaId }: { mediaId: string }) => {
        if (mediaId === "image-1") await firstResolution;
        return {
          url: `https://signed.example/${mediaId}`,
          mediaType: mediaId === "image-1" ? "image/jpeg" : "image/png",
        };
      },
    );

    const compilation = compileLangfuseMediaMessages({
      projectId: "project-1",
      messages: [userMessage(`${imageRef} ${secondImageRef}`)],
      adapter: LLMAdapter.OpenAI,
      transport: "url",
      resolveMedia: parallelResolveMedia,
    });

    try {
      expect(parallelResolveMedia).toHaveBeenCalledTimes(2);
    } finally {
      releaseFirst();
      await compilation;
    }
  });

  it("sends media bytes inline without changing text and file order", async () => {
    const fetchMedia = vi.fn().mockResolvedValue(new Uint8Array([1, 2, 3]));

    const result = await compileLangfuseMediaMessages({
      projectId: "project-1",
      messages: [userMessage(`before ${imageRef} after`)],
      adapter: LLMAdapter.OpenAI,
      transport: "inline",
      resolveMedia,
      fetchMedia,
    });

    expect(result.providerMessages).toEqual([
      {
        role: "user",
        content: [
          { type: "text", text: "before " },
          {
            type: "file",
            data: new Uint8Array([1, 2, 3]),
            mediaType: "image/jpeg",
          },
          { type: "text", text: " after" },
        ],
      },
    ]);
    expect(fetchMedia).toHaveBeenCalledWith(
      "https://signed.example/image-1?signature=secret",
    );
  });

  it("loads default inline media directly from internal storage", async () => {
    mediaStorageMocks.findUnique.mockResolvedValueOnce({
      uploadHttpStatus: 200,
      contentType: "image/jpeg",
      bucketName: "media",
      bucketPath: "project-1/image-1.jpeg",
      contentLength: 3n,
    });
    mediaStorageMocks.getSignedUrl.mockResolvedValueOnce(
      "https://browser-facing.example/image-1?signature=secret",
    );
    mediaStorageMocks.downloadBytes.mockResolvedValueOnce(
      new Uint8Array([1, 2, 3]),
    );
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    const result = await compileLangfuseMediaMessages({
      projectId: "project-1",
      messages: [userMessage(imageRef)],
      adapter: LLMAdapter.OpenAI,
      transport: "inline",
      maxInlineMediaBytes: 1024,
    });

    expect(result.providerMessages).toEqual([
      {
        role: "user",
        content: [
          {
            type: "file",
            data: new Uint8Array([1, 2, 3]),
            mediaType: "image/jpeg",
          },
        ],
      },
    ]);
    expect(mediaStorageMocks.downloadBytes).toHaveBeenCalledWith(
      "project-1/image-1.jpeg",
      1024,
    );
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("rejects declared inline media above the byte limit before download", async () => {
    const fetchMedia = vi.fn();

    await expect(
      compileLangfuseMediaMessages({
        projectId: "project-1",
        messages: [userMessage(imageRef)],
        adapter: LLMAdapter.OpenAI,
        transport: "inline",
        maxInlineMediaBytes: 2,
        resolveMedia,
        fetchMedia,
      }),
    ).rejects.toMatchObject({
      name: "LLMValidationError",
      message: "Media asset image-1 could not be loaded for inline model input",
    });
    expect(fetchMedia).not.toHaveBeenCalled();
  });

  it("rejects downloaded inline media above the byte limit", async () => {
    const resolver = vi.fn().mockResolvedValue({
      url: "https://signed.example/image-1?signature=secret",
      mediaType: "image/jpeg",
    });
    const fetchMedia = vi.fn().mockResolvedValue(new Uint8Array([1, 2, 3]));

    await expect(
      compileLangfuseMediaMessages({
        projectId: "project-1",
        messages: [userMessage(imageRef)],
        adapter: LLMAdapter.OpenAI,
        transport: "inline",
        maxInlineMediaBytes: 2,
        resolveMedia: resolver,
        fetchMedia,
      }),
    ).rejects.toMatchObject({
      name: "LLMValidationError",
      message: "Media asset image-1 could not be loaded for inline model input",
    });
    expect(fetchMedia).toHaveBeenCalledOnce();
  });

  it("fails without URL fallback when inline media cannot be loaded", async () => {
    const fetchMedia = vi.fn().mockRejectedValue(new Error("download failed"));

    await expect(
      compileLangfuseMediaMessages({
        projectId: "project-1",
        messages: [userMessage(imageRef)],
        adapter: LLMAdapter.OpenAI,
        transport: "inline",
        resolveMedia,
        fetchMedia,
      }),
    ).rejects.toMatchObject({
      name: "LLMValidationError",
      message: "Media asset image-1 could not be loaded for inline model input",
    });
  });

  it("keeps supported references as plain text when media transport is disabled", async () => {
    const fetchMedia = vi.fn();
    const messages: ChatMessage[] = [
      {
        role: ChatMessageRole.System,
        type: ChatMessageType.System,
        content: imageRef,
      },
      userMessage(`inspect ${imageRef}`),
    ];

    await expect(
      compileLangfuseMediaMessages({
        projectId: "project-1",
        messages,
        adapter: LLMAdapter.OpenAI,
        transport: "disabled",
        resolveMedia,
        fetchMedia,
      }),
    ).resolves.toEqual({
      providerMessages: [
        { role: "system", content: imageRef },
        { role: "user", content: `inspect ${imageRef}` },
      ],
      traceMessages: [
        { role: "system", content: imageRef },
        { role: "user", content: `inspect ${imageRef}` },
      ],
    });
    expect(resolveMedia).not.toHaveBeenCalled();
    expect(fetchMedia).not.toHaveBeenCalled();
  });

  it.each([
    ["unknown MIME", unknownRef, "application/zip"],
    ["field-size placeholder", fieldSizeLimitRef, "text/plain"],
  ])(
    "leaves %s references as provider text but exposes them as trace media",
    async (_label, reference, mediaType) => {
      const resolver = vi.fn();
      const result = await compileLangfuseMediaMessages({
        projectId: "project-1",
        messages: [userMessage(`inspect ${reference}`)],
        adapter: LLMAdapter.Anthropic,
        resolveMedia: resolver,
      });

      expect(result).toEqual({
        providerMessages: [{ role: "user", content: `inspect ${reference}` }],
        traceMessages: [
          {
            role: "user",
            content: [
              { type: "text", text: "inspect " },
              { type: "file", data: reference, mediaType },
            ],
          },
        ],
      });
      expect(resolver).not.toHaveBeenCalled();
    },
  );

  it("leaves media references as provider text for Bedrock URL transport", async () => {
    const resolver = vi.fn();

    const result = await compileLangfuseMediaMessages({
      projectId: "project-1",
      messages: [userMessage(`inspect ${imageRef}`)],
      adapter: LLMAdapter.Bedrock,
      transport: "url",
      resolveMedia: resolver,
    });

    expect(result).toEqual({
      providerMessages: [{ role: "user", content: `inspect ${imageRef}` }],
      traceMessages: [
        {
          role: "user",
          content: [
            { type: "text", text: "inspect " },
            {
              type: "file",
              data: imageRef,
              mediaType: "image/jpeg",
            },
          ],
        },
      ],
    });
    expect(resolver).not.toHaveBeenCalled();
  });

  it("sends media bytes inline for Bedrock when explicitly configured", async () => {
    const fetchMedia = vi.fn().mockResolvedValue(new Uint8Array([1, 2, 3]));

    const result = await compileLangfuseMediaMessages({
      projectId: "project-1",
      messages: [userMessage(`inspect ${imageRef}`)],
      adapter: LLMAdapter.Bedrock,
      transport: "inline",
      resolveMedia,
      fetchMedia,
    });

    expect(result.providerMessages).toEqual([
      {
        role: "user",
        content: [
          { type: "text", text: "inspect " },
          {
            type: "file",
            data: new Uint8Array([1, 2, 3]),
            mediaType: "image/jpeg",
          },
        ],
      },
    ]);
    expect(resolveMedia).toHaveBeenCalledOnce();
    expect(fetchMedia).toHaveBeenCalledOnce();
  });

  it.each([
    [ChatMessageRole.System, ChatMessageType.System],
    [ChatMessageRole.Developer, ChatMessageType.Developer],
    [ChatMessageRole.Assistant, ChatMessageType.AssistantText],
  ])(
    "expands supported media after the adapter normalizes a %s message to user",
    async (role, type) => {
      await expect(
        compileLangfuseMediaMessages({
          projectId: "project-1",
          messages: [{ role, type, content: imageRef } as ChatMessage],
          adapter: LLMAdapter.GoogleAIStudio,
          transport: "url",
          resolveMedia,
        }),
      ).resolves.toEqual({
        providerMessages: [
          {
            role: "user",
            content: [
              {
                type: "file",
                data: new URL(
                  "https://signed.example/image-1?signature=secret",
                ),
                mediaType: "image/jpeg",
              },
            ],
          },
        ],
        traceMessages: [
          {
            role: "user",
            content: [
              { type: "file", data: imageRef, mediaType: "image/jpeg" },
            ],
          },
        ],
      });
      expect(resolveMedia).toHaveBeenCalledOnce();
    },
  );

  it("expands supported media in normalized assistant messages", async () => {
    await expect(
      compileLangfuseMediaMessages({
        projectId: "project-1",
        messages: [
          userMessage("Describe the result"),
          {
            role: ChatMessageRole.Assistant,
            type: ChatMessageType.AssistantText,
            content: `result ${imageRef}`,
          },
        ],
        adapter: LLMAdapter.OpenAI,
        transport: "url",
        resolveMedia,
      }),
    ).resolves.toEqual({
      providerMessages: [
        { role: "user", content: "Describe the result" },
        {
          role: "assistant",
          content: [
            { type: "text", text: "result " },
            {
              type: "file",
              data: new URL("https://signed.example/image-1?signature=secret"),
              mediaType: "image/jpeg",
            },
          ],
        },
      ],
      traceMessages: [
        { role: "user", content: "Describe the result" },
        {
          role: "assistant",
          content: [
            { type: "text", text: "result " },
            { type: "file", data: imageRef, mediaType: "image/jpeg" },
          ],
        },
      ],
    });
  });

  it("fails locally when a project-scoped media reference cannot be resolved", async () => {
    const resolver = vi.fn().mockResolvedValue(null);

    await expect(
      compileLangfuseMediaMessages({
        projectId: "project-1",
        messages: [userMessage(imageRef)],
        adapter: LLMAdapter.OpenAI,
        resolveMedia: resolver,
      }),
    ).rejects.toMatchObject({
      name: "LLMValidationError",
      code: "media-not-found",
      message: "Media asset image-1 was not found in this project",
    });
    expect(resolver).toHaveBeenCalledWith({
      projectId: "project-1",
      mediaId: "image-1",
      mediaType: "image/jpeg",
    });
  });
});

describe("resolveEvaluatorMediaTransport", () => {
  it.each([
    [undefined, undefined, "inline"],
    [undefined, "DEV", "url"],
    [undefined, "EU", "url"],
    ["disabled", "EU", "disabled"],
    ["inline", "EU", "inline"],
    ["url", undefined, "url"],
  ] as const)(
    "resolves configured=%s cloudRegion=%s to %s",
    (configured, cloudRegion, expected) => {
      expect(resolveEvaluatorMediaTransport({ configured, cloudRegion })).toBe(
        expected,
      );
    },
  );
});

describe("resolveProjectMedia", () => {
  it("queries by both project and media id and returns null for missing/cross-project media", async () => {
    mediaStorageMocks.findUnique.mockResolvedValueOnce(null);

    await expect(
      resolveProjectMedia({
        projectId: "project-1",
        mediaId: "foreign-image",
        mediaType: "image/jpeg",
      }),
    ).resolves.toBeNull();
    expect(mediaStorageMocks.findUnique).toHaveBeenCalledWith({
      where: {
        projectId_id: { projectId: "project-1", id: "foreign-image" },
      },
    });
    expect(mediaStorageMocks.getSignedUrl).not.toHaveBeenCalled();
  });

  it("signs an uploaded project media object for two minutes without downloading it", async () => {
    mediaStorageMocks.findUnique.mockResolvedValueOnce({
      uploadHttpStatus: 200,
      contentType: "image/jpeg",
      bucketName: "media",
      bucketPath: "project-1/image-1.jpeg",
      contentLength: 3n,
    });
    mediaStorageMocks.getSignedUrl.mockResolvedValueOnce(
      "https://signed.example/image-1?signature=secret",
    );

    await expect(
      resolveProjectMedia({
        projectId: "project-1",
        mediaId: "image-1",
        mediaType: "image/jpeg",
      }),
    ).resolves.toEqual({
      url: "https://signed.example/image-1?signature=secret",
      mediaType: "image/jpeg",
      contentLength: 3,
      bucketName: "media",
      bucketPath: "project-1/image-1.jpeg",
    });
    expect(mediaStorageMocks.getSignedUrl).toHaveBeenCalledWith(
      "project-1/image-1.jpeg",
      120,
      false,
      "image/jpeg",
    );
  });
});

describe("normalizeEvaluatorMediaType", () => {
  it.each([
    ["image/jpg", "image/jpeg"],
    ["audio/mp3", "audio/mpeg"],
    ["audio/x-wav", "audio/wav"],
  ])("normalizes %s", (input, expected) => {
    expect(normalizeEvaluatorMediaType(input)).toBe(expected);
  });
});
