import { Readable, Writable } from "node:stream";
import { type NextApiRequest, type NextApiResponse } from "next";

const mockEnv = vi.hoisted(() => ({
  env: {
    NEXT_PUBLIC_BASE_PATH: "" as string | undefined,
    LANGFUSE_S3_MEDIA_DOWNLOAD_PROXY_ENABLED: "true" as "true" | "false",
    LANGFUSE_S3_MEDIA_DOWNLOAD_URL_EXPIRY_SECONDS: 3600,
  },
}));

vi.mock("@/src/env.mjs", () => mockEnv);

const { getServerAuthSessionMock, findUniqueMock, downloadStreamMock } =
  vi.hoisted(() => ({
    getServerAuthSessionMock: vi.fn(),
    findUniqueMock: vi.fn(),
    downloadStreamMock: vi.fn(),
  }));

vi.mock("@/src/server/auth", () => ({
  getServerAuthSession: getServerAuthSessionMock,
}));

vi.mock("@langfuse/shared/src/db", () => ({
  prisma: { media: { findUnique: findUniqueMock } },
}));

vi.mock("@/src/features/media/server/getMediaStorageClient", () => ({
  getMediaStorageServiceClient: () => ({ downloadStream: downloadStreamMock }),
}));

import handler from "@/src/pages/api/project/[projectId]/media/[mediaId]";
import {
  getMediaProxyPath,
  getMediaProxyResponseHeaders,
} from "@/src/features/media/server/mediaDownloadProxy";

const makeSession = (projectIds: string[]) => ({
  user: {
    organizations: [
      { id: "org-1", projects: projectIds.map((id) => ({ id })) },
    ],
  },
});

const makeMedia = (overrides: Record<string, unknown> = {}) => ({
  id: "media-1",
  projectId: "proj-1",
  bucketName: "media-bucket",
  bucketPath: "proj-1/media-1.png",
  contentType: "image/png",
  contentLength: BigInt(4),
  uploadHttpStatus: 200,
  ...overrides,
});

const makeReqRes = (opts: {
  method?: string;
  query?: Record<string, string | string[]>;
}) => {
  const chunks: Buffer[] = [];
  const headers: Record<string, string> = {};
  const res = new Writable({
    write(chunk, _encoding, callback) {
      chunks.push(Buffer.from(chunk));
      callback();
    },
  }) as Writable & {
    statusCode?: number;
    body?: unknown;
    setHeader: (name: string, value: string) => void;
    status: (code: number) => typeof res;
    json: (body: unknown) => typeof res;
  };
  res.setHeader = (name, value) => {
    headers[name.toLowerCase()] = value;
  };
  res.status = (code) => {
    res.statusCode = code;
    return res;
  };
  res.json = (body) => {
    res.body = body;
    return res;
  };
  const req = {
    method: opts.method ?? "GET",
    query: opts.query ?? { projectId: "proj-1", mediaId: "media-1" },
    headers: {},
  } as unknown as NextApiRequest;
  return {
    req,
    res,
    headers,
    body: () => Buffer.concat(chunks),
    run: () => handler(req, res as unknown as NextApiResponse),
  };
};

describe("media download proxy helpers", () => {
  afterEach(() => {
    mockEnv.env.NEXT_PUBLIC_BASE_PATH = "";
  });

  it("builds the proxy path and prefixes the base path", () => {
    expect(getMediaProxyPath("proj-1", "media-1")).toBe(
      "/api/project/proj-1/media/media-1",
    );
    mockEnv.env.NEXT_PUBLIC_BASE_PATH = "/langfuse";
    expect(getMediaProxyPath("proj-1", "media-1")).toBe(
      "/langfuse/api/project/proj-1/media/media-1",
    );
  });

  it("serves safe-inline types inline", () => {
    expect(
      getMediaProxyResponseHeaders({
        contentType: "image/png",
        bucketPath: "proj-1/media-1.png",
      }),
    ).toEqual({
      "Content-Type": "image/png",
      "X-Content-Type-Options": "nosniff",
    });
  });

  it.each([
    ["text/html", "html"],
    ["image/svg+xml", "svg"],
    ["application/xml", "xml"],
    ["application/javascript", "js"],
  ])("serves %s as a sandboxed attachment", (contentType, extension) => {
    expect(
      getMediaProxyResponseHeaders({
        contentType,
        bucketPath: `prefix/proj-1/media-1.${extension}`,
      }),
    ).toEqual({
      "Content-Type": contentType,
      "X-Content-Type-Options": "nosniff",
      "Content-Disposition": `attachment; filename="media-1.${extension}"`,
      "Content-Security-Policy": "sandbox; default-src 'none'",
    });
  });
});

describe("GET /api/project/[projectId]/media/[mediaId]", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockEnv.env.LANGFUSE_S3_MEDIA_DOWNLOAD_PROXY_ENABLED = "true";
  });

  it("returns 404 when the proxy is disabled", async () => {
    mockEnv.env.LANGFUSE_S3_MEDIA_DOWNLOAD_PROXY_ENABLED = "false";
    getServerAuthSessionMock.mockResolvedValue(makeSession(["proj-1"]));
    const { res, run } = makeReqRes({});

    await run();

    expect(res.statusCode).toBe(404);
    expect(findUniqueMock).not.toHaveBeenCalled();
    expect(downloadStreamMock).not.toHaveBeenCalled();
  });

  it("returns 405 for non-GET methods", async () => {
    const { res, run } = makeReqRes({ method: "POST" });

    await run();

    expect(res.statusCode).toBe(405);
  });

  it("returns 401 without a session", async () => {
    getServerAuthSessionMock.mockResolvedValue(null);
    const { res, run } = makeReqRes({});

    await run();

    expect(res.statusCode).toBe(401);
    expect(findUniqueMock).not.toHaveBeenCalled();
  });

  it("returns 403 for a user who is not a member of the project", async () => {
    getServerAuthSessionMock.mockResolvedValue(makeSession(["proj-other"]));
    const { res, run } = makeReqRes({});

    await run();

    expect(res.statusCode).toBe(403);
    expect(findUniqueMock).not.toHaveBeenCalled();
    expect(downloadStreamMock).not.toHaveBeenCalled();
  });

  it("returns 404 for media that is missing or not uploaded", async () => {
    getServerAuthSessionMock.mockResolvedValue(makeSession(["proj-1"]));
    findUniqueMock.mockResolvedValueOnce(null);
    const missing = makeReqRes({});
    await missing.run();
    expect(missing.res.statusCode).toBe(404);

    findUniqueMock.mockResolvedValueOnce(makeMedia({ uploadHttpStatus: 403 }));
    const failed = makeReqRes({});
    await failed.run();
    expect(failed.res.statusCode).toBe(404);

    expect(downloadStreamMock).not.toHaveBeenCalled();
  });

  it("looks up media scoped to the requested project", async () => {
    getServerAuthSessionMock.mockResolvedValue(makeSession(["proj-1"]));
    findUniqueMock.mockResolvedValue(null);
    const { run } = makeReqRes({});

    await run();

    expect(findUniqueMock).toHaveBeenCalledWith({
      where: { projectId_id: { projectId: "proj-1", id: "media-1" } },
    });
  });

  it("streams the stored bytes with inline headers for safe types", async () => {
    const bytes = Buffer.from([0x89, 0x50, 0x00, 0xff]);
    getServerAuthSessionMock.mockResolvedValue(makeSession(["proj-1"]));
    findUniqueMock.mockResolvedValue(makeMedia());
    downloadStreamMock.mockResolvedValue(Readable.from([bytes]));
    const { res, headers, body, run } = makeReqRes({});

    await run();

    expect(downloadStreamMock).toHaveBeenCalledWith("proj-1/media-1.png");
    expect(res.statusCode).toBe(200);
    expect(headers["content-type"]).toBe("image/png");
    expect(headers["content-length"]).toBe("4");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["content-disposition"]).toBeUndefined();
    expect(body().equals(bytes)).toBe(true);
  });

  it("serves HTML as a sandboxed attachment", async () => {
    getServerAuthSessionMock.mockResolvedValue(makeSession(["proj-1"]));
    findUniqueMock.mockResolvedValue(
      makeMedia({
        contentType: "text/html",
        bucketPath: "proj-1/media-1.html",
      }),
    );
    downloadStreamMock.mockResolvedValue(Readable.from(["<script>"]));
    const { res, headers, run } = makeReqRes({});

    await run();

    expect(res.statusCode).toBe(200);
    expect(headers["content-disposition"]).toBe(
      'attachment; filename="media-1.html"',
    );
    expect(headers["content-security-policy"]).toBe(
      "sandbox; default-src 'none'",
    );
    expect(headers["x-content-type-options"]).toBe("nosniff");
  });

  it("returns 500 when storage cannot be read", async () => {
    getServerAuthSessionMock.mockResolvedValue(makeSession(["proj-1"]));
    findUniqueMock.mockResolvedValue(makeMedia());
    downloadStreamMock.mockRejectedValue(new Error("storage down"));
    const { res, run } = makeReqRes({});

    await run();

    expect(res.statusCode).toBe(500);
  });
});
