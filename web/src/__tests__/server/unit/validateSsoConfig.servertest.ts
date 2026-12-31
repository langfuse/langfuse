import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockFetchWithSecureRedirects, mockValidateWebhookURL } = vi.hoisted(
  () => ({
    mockFetchWithSecureRedirects: vi.fn(),
    mockValidateWebhookURL: vi.fn(),
  }),
);

vi.mock("@langfuse/shared/src/server", () => ({
  fetchWithSecureRedirects: mockFetchWithSecureRedirects,
  validateWebhookURL: mockValidateWebhookURL,
}));

vi.mock("@langfuse/shared/src/env", () => ({
  env: {},
}));

import { validateSsoConfig } from "@/src/ee/features/multi-tenant-sso/validateSsoConfig";

const customSsoPayload = {
  domain: "example.com",
  authProvider: "custom" as const,
  authConfig: {
    clientId: "client-id",
    clientSecret: "client-secret",
    issuer: "https://idp.example.com",
  },
};

function makeStreamResponse(
  chunks: Uint8Array[],
  headers: Record<string, string> = {},
) {
  let index = 0;
  let canceled = false;
  const body = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        if (index >= chunks.length) {
          controller.close();
          return;
        }
        controller.enqueue(chunks[index++]);
      },
      cancel() {
        canceled = true;
      },
    },
    { highWaterMark: 0 },
  );
  return {
    response: new Response(body, { status: 200, headers }),
    wasCanceled: () => canceled,
  };
}

describe("validateSsoConfig OIDC discovery response size limit", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockValidateWebhookURL.mockResolvedValue(undefined);
  });

  it("accepts a valid discovery document within the 1 MB limit", async () => {
    const payload = JSON.stringify({
      issuer: "https://idp.example.com",
      authorization_endpoint: "https://idp.example.com/authorize",
      token_endpoint: "https://idp.example.com/token",
      jwks_uri: "https://idp.example.com/jwks",
    });
    mockFetchWithSecureRedirects.mockResolvedValue({
      response: new Response(payload, {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    });

    await expect(validateSsoConfig(customSsoPayload)).resolves.toBeUndefined();
  });

  it("rejects responses whose Content-Length exceeds 1 MB without reading the stream", async () => {
    const overs = makeStreamResponse(
      [new TextEncoder().encode("x".repeat(64))],
      { "content-length": String(2 * 1024 * 1024) },
    );
    mockFetchWithSecureRedirects.mockResolvedValue({
      response: overs.response,
    });

    await expect(validateSsoConfig(customSsoPayload)).rejects.toThrow(/1 MB/i);
    expect(overs.wasCanceled()).toBe(true);
  });

  it("cancels and rejects chunked responses that stream past 1 MB", async () => {
    const chunk = new Uint8Array(256 * 1024).fill(0x61);
    const overs = makeStreamResponse([chunk, chunk, chunk, chunk, chunk]);
    mockFetchWithSecureRedirects.mockResolvedValue({
      response: overs.response,
    });

    await expect(validateSsoConfig(customSsoPayload)).rejects.toThrow(/1 MB/i);
    expect(overs.wasCanceled()).toBe(true);
  });

  it("preserves UTF-8 characters split across stream chunks", async () => {
    const payload = JSON.stringify({
      issuer: "https://idp.example.com",
      authorization_endpoint: "https://idp.example.com/authorize?note=héllo",
      token_endpoint: "https://idp.example.com/token",
      jwks_uri: "https://idp.example.com/jwks",
    });
    const bytes = new TextEncoder().encode(payload);
    const splitAt = bytes.indexOf(0xc3) + 1;
    const stream = makeStreamResponse([
      bytes.slice(0, splitAt),
      bytes.slice(splitAt),
    ]);
    mockFetchWithSecureRedirects.mockResolvedValue({
      response: stream.response,
    });

    await expect(validateSsoConfig(customSsoPayload)).resolves.toBeUndefined();
  });
});
