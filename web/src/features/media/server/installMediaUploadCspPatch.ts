import { readFileSync } from "node:fs";
import { ServerResponse } from "node:http";
import { getMediaUploadConnectSources } from "./getMediaUploadConnectSources.mjs";

const CSP_HEADER = "content-security-policy";

type InstallMediaUploadCspPatchOptions = {
  routesManifestPath: string;
  endpoint?: string;
  bucket?: string;
  forcePathStyle?: string;
};

type RoutesManifest = {
  headers?: { headers?: { key: string; value: string }[] }[];
};

/**
 * Adds the runtime media upload origins to the Content-Security-Policy that
 * `next build` baked into the routes manifest. Official images are built
 * without the media upload env vars, and Next.js serves config headers only
 * from that manifest. Responses whose CSP is not exactly the baked policy are
 * left alone, so Next.js keeps deciding which routes carry the policy.
 *
 * Returns a function that restores the original `setHeader`, or `undefined`
 * when nothing was installed. On any problem the baked policy stays in place.
 */
export function installMediaUploadCspPatch({
  routesManifestPath,
  ...mediaUploadConfig
}: InstallMediaUploadCspPatchOptions): (() => void) | undefined {
  const sources = getMediaUploadConnectSources(mediaUploadConfig);
  if (sources.length === 0) return undefined;

  const bakedCsp = readBakedCsp(routesManifestPath);
  if (bakedCsp === undefined) {
    console.warn(
      "Content-Security-Policy: could not read a single policy from the routes manifest; browser media uploads to the configured endpoint stay blocked.",
    );
    return undefined;
  }

  const patchedCsp = addConnectSources(bakedCsp, sources);
  if (patchedCsp === undefined) {
    console.warn(
      "Content-Security-Policy: the baked policy has no single connect-src directive; browser media uploads to the configured endpoint stay blocked.",
    );
    return undefined;
  }
  if (patchedCsp === bakedCsp) return undefined;

  // Next.js applies routes-manifest headers through `res.setHeader` on the
  // router server's responses, after this instrumentation hook has run.
  const originalSetHeader = ServerResponse.prototype.setHeader;
  ServerResponse.prototype.setHeader = function setHeader(name, value) {
    const isBakedCsp =
      value === bakedCsp &&
      typeof name === "string" &&
      name.toLowerCase() === CSP_HEADER;
    return originalSetHeader.call(this, name, isBakedCsp ? patchedCsp : value);
  };
  console.log(
    `Content-Security-Policy: allowing media uploads to ${sources.join(", ")}`,
  );

  return () => {
    ServerResponse.prototype.setHeader = originalSetHeader;
  };
}

function readBakedCsp(routesManifestPath: string): string | undefined {
  let manifest: RoutesManifest;
  try {
    manifest = JSON.parse(readFileSync(routesManifestPath, "utf8"));
  } catch {
    return undefined;
  }
  const values = new Set(
    (manifest.headers ?? []).flatMap((rule) =>
      (rule.headers ?? [])
        .filter((header) => header.key.toLowerCase() === CSP_HEADER)
        .map((header) => header.value),
    ),
  );
  if (values.size !== 1) return undefined;
  const [value] = values;
  return typeof value === "string" ? value : undefined;
}

function addConnectSources(csp: string, sources: string[]): string | undefined {
  const directives = csp.split(";");
  const connectSrcIndexes = directives.flatMap((directive, index) =>
    directive.trim().split(/\s+/)[0] === "connect-src" ? [index] : [],
  );
  if (connectSrcIndexes.length !== 1) return undefined;

  const [index] = connectSrcIndexes;
  const existing = new Set(directives[index].trim().split(/\s+/));
  const missing = sources.filter((source) => !existing.has(source));
  if (missing.length === 0) return csp;

  directives[index] = `${directives[index].trimEnd()} ${missing.join(" ")}`;
  return directives.join(";");
}
