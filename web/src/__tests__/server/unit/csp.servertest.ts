import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { getMediaUploadConnectSources } from "@/src/features/media/server/getMediaUploadConnectSources.mjs";
import { installMediaUploadCspPatch } from "@/src/features/media/server/installMediaUploadCspPatch";

const getCsp = (cloudRegion?: string) =>
  execFileSync(
    process.execPath,
    [
      "--input-type=module",
      "--eval",
      `
        const config = (await import("./next.config.mjs")).default;
        const headers = await config.headers();
        console.log(headers.flatMap((rule) => rule.headers).find((header) => header.key === "Content-Security-Policy").value);
      `,
    ],
    {
      cwd: process.cwd(),
      env: {
        ...process.env,
        DOCKER_BUILD: "1",
        LANGFUSE_S3_MEDIA_UPLOAD_ENDPOINT: "",
        NEXT_PUBLIC_LANGFUSE_CLOUD_REGION: cloudRegion,
      },
      encoding: "utf8",
    },
  ).trim();

const getConnectSrc = (csp: string) =>
  csp
    .match(/connect-src ([^;]*);/)?.[1]
    .trim()
    .split(/\s+/);

describe("Content Security Policy", () => {
  it("allows the local MinIO endpoint in self-hosted Docker builds", () => {
    expect(getCsp()).toContain("connect-src 'self' http://localhost:*");
  });

  it("does not allow local connections in Cloud", () => {
    expect(getCsp("US")).not.toContain("connect-src 'self' http://localhost:*");
  });

  it("allows the newsletter signup on the bare langfuse.com host in self-hosted builds", () => {
    expect(getConnectSrc(getCsp())).toContain("https://langfuse.com");
  });

  it("does not allow the bare langfuse.com host in Cloud", () => {
    expect(getConnectSrc(getCsp("US"))).not.toContain("https://langfuse.com");
  });
});

describe("getMediaUploadConnectSources", () => {
  it.each([
    [
      "https://minio.example.com:9443/some/path?x=1#y",
      "https://minio.example.com:9443",
    ],
    ["https://user:secret@s3.example.com", "https://s3.example.com"],
    ["http://minio:9090", "http://minio:9090"],
    ["https://S3.Example.com:443/", "https://s3.example.com"],
  ])("reduces %s to its exact origin", (endpoint, origin) => {
    expect(
      getMediaUploadConnectSources({ endpoint, forcePathStyle: "true" }),
    ).toEqual([origin]);
  });

  it.each([
    undefined,
    "",
    "not a url",
    "minio.example.com:9000",
    "ftp://minio.example.com",
    "javascript:alert(1)",
    "data:text/plain,hi",
    "https://*.example.com",
    "https://example.com;script-src *",
    "https://example.com'; script-src *",
    "https://exa mple.com",
    "https://[::1]:9000",
    "https://-bad.example.com",
  ])("allows nothing for %j", (endpoint) => {
    expect(getMediaUploadConnectSources({ endpoint, bucket: "media" })).toEqual(
      [],
    );
  });

  it("adds the exact bucket origin for virtual-hosted uploads", () => {
    expect(
      getMediaUploadConnectSources({
        endpoint: "https://s3.example.com:9443",
        bucket: "media",
        forcePathStyle: "false",
      }),
    ).toEqual([
      "https://s3.example.com:9443",
      "https://media.s3.example.com:9443",
    ]);
  });

  it.each([
    ["path-style uploads", "https://s3.example.com", "media", "true"],
    ["no bucket", "https://s3.example.com", undefined, undefined],
    ["an IP endpoint", "http://10.0.0.5:9000", "media", undefined],
    ["a wildcard bucket", "https://s3.example.com", "*", undefined],
    ["a bucket with a path", "https://s3.example.com", "evil.com/x", undefined],
    [
      "a bucket with credentials",
      "https://s3.example.com",
      "a@evil.com",
      undefined,
    ],
    ["a bucket with a directive", "https://s3.example.com", "a;b", undefined],
    ["an uppercase bucket", "https://s3.example.com", "Media", undefined],
  ])("adds no bucket origin for %s", (_, endpoint, bucket, forcePathStyle) => {
    expect(
      getMediaUploadConnectSources({ endpoint, bucket, forcePathStyle }),
    ).toEqual([new URL(endpoint).origin]);
  });
});

describe("installMediaUploadCspPatch", () => {
  let restore: (() => void) | undefined;
  afterEach(() => {
    restore?.();
    restore = undefined;
  });

  const writeManifest = (contents: string) => {
    const path = join(mkdtempSync(join(tmpdir(), "csp-")), "manifest.json");
    writeFileSync(path, contents);
    return path;
  };

  const manifestFor = (csp: string) =>
    writeManifest(
      JSON.stringify({
        headers: [
          {
            source: "/:path((?!api).*)*",
            headers: [{ key: "Content-Security-Policy", value: csp }],
          },
        ],
      }),
    );

  // Next.js applies routes-manifest headers with `res.setHeader`.
  const fetchCsp = async (csp: string) => {
    const server = createServer((_, res) => {
      res.setHeader("Content-Security-Policy", csp);
      res.end();
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    try {
      const { port } = server.address() as AddressInfo;
      const response = await fetch(`http://127.0.0.1:${port}/`);
      return response.headers.get("content-security-policy");
    } finally {
      server.close();
    }
  };

  const config = {
    endpoint: "https://minio.example.com:9443/bucket",
    bucket: "media",
    forcePathStyle: "false",
  };

  it("adds the configured origins to connect-src of the baked policy only", async () => {
    const baked = getCsp();
    restore = installMediaUploadCspPatch({
      routesManifestPath: manifestFor(baked),
      ...config,
    });

    const patched = await fetchCsp(baked);
    expect(getConnectSrc(patched!)).toEqual([
      ...getConnectSrc(baked)!,
      "https://minio.example.com:9443",
      "https://media.minio.example.com:9443",
    ]);
    const withoutConnectSrc = (csp: string) =>
      csp.split(";").filter((d) => !d.trim().startsWith("connect-src"));
    expect(withoutConnectSrc(patched!)).toEqual(withoutConnectSrc(baked));
    expect(await fetchCsp("default-src 'none'")).toBe("default-src 'none'");
  });

  it.each([
    ["an unreadable manifest", "{"],
    ["a manifest without a policy", JSON.stringify({ headers: [] })],
  ])("keeps the baked policy for %s", async (_, contents) => {
    restore = installMediaUploadCspPatch({
      routesManifestPath: writeManifest(contents),
      ...config,
    });

    expect(restore).toBeUndefined();
    expect(await fetchCsp("connect-src 'self';")).toBe("connect-src 'self';");
  });

  it("installs nothing without a valid endpoint", () => {
    restore = installMediaUploadCspPatch({
      routesManifestPath: manifestFor("connect-src 'self';"),
      endpoint: "https://*.example.com",
    });

    expect(restore).toBeUndefined();
  });
});
