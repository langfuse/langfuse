const { validateOutboundUrlHostMock } = vi.hoisted(() => ({
  validateOutboundUrlHostMock:
    vi.fn<(options: { url: URL }) => Promise<void>>(),
}));

vi.mock("@langfuse/shared/src/server", async (importOriginal) => {
  const actual = await importOriginal();

  return {
    ...(actual as object),
    logger: {
      debug: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    },
    validateOutboundUrlHost: validateOutboundUrlHostMock,
  };
});

import {
  isValidAndSecureUrl,
  isValidMediaUrl,
} from "@/src/server/api/routers/utilities";

const fetchMock = vi.fn<typeof fetch>();
vi.stubGlobal("fetch", fetchMock);

describe("utilities image URL validation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    validateOutboundUrlHostMock.mockImplementation(async ({ url }) => {
      if (url.hostname === "169.254.169.254") {
        throw new Error("Blocked IP address detected");
      }
    });
  });

  it("rejects image URLs that redirect to blocked IP literals", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(null, {
        status: 302,
        headers: { Location: "https://169.254.169.254/latest/meta-data/" },
      }),
    );

    await expect(
      isValidMediaUrl("https://attacker.example.com/image.png", "image"),
    ).resolves.toBe(false);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({
      method: "HEAD",
      redirect: "manual",
    });
  });

  it("rejects pre-signed S3 URLs that redirect to blocked IP literals", async () => {
    const s3Url =
      "https://bucket.s3.amazonaws.com/image.png?X-Amz-Signature=signature";

    fetchMock.mockResolvedValueOnce(
      new Response(null, {
        status: 302,
        headers: { Location: "https://169.254.169.254/latest/meta-data/" },
      }),
    );

    await expect(isValidMediaUrl(s3Url, "image")).resolves.toBe(false);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({
      method: "HEAD",
      redirect: "manual",
    });
  });

  it("follows redirects after validating each target", async () => {
    fetchMock
      .mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { Location: "https://images.example.com/final.png" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(null, {
          status: 200,
          headers: { "content-type": "image/png" },
        }),
      );

    await expect(
      isValidMediaUrl("https://attacker.example.com/image.png", "image"),
    ).resolves.toBe(true);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(validateOutboundUrlHostMock).toHaveBeenCalledWith(
      expect.objectContaining({
        url: expect.objectContaining({ hostname: "attacker.example.com" }),
      }),
    );
    expect(validateOutboundUrlHostMock).toHaveBeenCalledWith(
      expect.objectContaining({
        url: expect.objectContaining({ hostname: "images.example.com" }),
      }),
    );
  });

  it.each([
    { served: "audio/mpeg", requested: "audio", isValid: true },
    { served: "audio/webm", requested: "video", isValid: true },
    { served: "Binary/Octet-Stream", requested: "video", isValid: true },
    { served: "application/octet-stream", requested: "image", isValid: true },
    { served: "audio/mpeg", requested: "image", isValid: false },
    { served: "text/html", requested: "video", isValid: false },
  ] as const)(
    "treats $served as valid=$isValid for requested $requested media",
    async ({ served, requested, isValid }) => {
      fetchMock.mockResolvedValueOnce(
        new Response(null, {
          status: 200,
          headers: { "content-type": served },
        }),
      );

      await expect(
        isValidMediaUrl("https://media.example.com/file", requested),
      ).resolves.toBe(isValid);
    },
  );

  it("validates GET-only URLs with a ranged GET when HEAD is rejected", async () => {
    fetchMock
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
      .mockResolvedValueOnce(
        new Response("ab", {
          status: 206,
          headers: { "content-type": "video/mp4" },
        }),
      );

    await expect(
      isValidMediaUrl("https://storage.example.com/clip.mp4?sig=1", "video"),
    ).resolves.toBe(true);
    expect(fetchMock.mock.calls[1]?.[1]).toMatchObject({
      method: "GET",
      headers: { Range: "bytes=0-1" },
    });
  });

  it("rejects URLs that fail shared outbound host validation", async () => {
    validateOutboundUrlHostMock.mockRejectedValueOnce(
      new Error("Blocked IP address detected"),
    );

    await expect(
      isValidAndSecureUrl("https://attacker.example.com/image.png"),
    ).resolves.toBe(false);
  });
});
