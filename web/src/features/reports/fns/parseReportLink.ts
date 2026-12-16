export type ReportLinkContext = {
  projectId?: string;
  reportId?: string;
  origin?: string;
  basePath?: string;
};

export type ParsedReportLink =
  | { kind: "document"; documentId: string; hash?: string }
  | { kind: "trace"; projectId: string; traceId: string; href: string }
  | {
      kind: "observation";
      projectId: string;
      traceId: string;
      observationId: string;
      href: string;
    }
  | { kind: "session"; projectId: string; sessionId: string; href: string }
  | { kind: "prompt"; projectId: string; promptName: string; href: string }
  | { kind: "skill"; projectId: string; skillRef: string; href: string }
  | { kind: "external"; href: string }
  | { kind: "unsafe" };

const RESERVED_TRACE_SEGMENTS = new Set(["setup"]);
const RESERVED_PROMPT_SEGMENTS = new Set(["new", "metrics", "prompt-detail"]);
const RESERVED_SKILL_SEGMENTS = new Set(["new"]);

function decodeSegment(segment: string): string | undefined {
  try {
    return decodeURIComponent(segment);
  } catch {
    return undefined;
  }
}

function splitTargetAndHash(raw: string): { target: string; hash?: string } {
  const hashIndex = raw.indexOf("#");
  if (hashIndex === -1) return { target: raw };
  const hash = raw.slice(hashIndex + 1);
  return {
    target: raw.slice(0, hashIndex),
    hash: hash.length > 0 ? hash : undefined,
  };
}

function stripBasePathPrefix(
  pathname: string,
  basePath: string | undefined,
): string {
  const normalized = basePath?.trim().replace(/\/+$/, "");
  if (!normalized || !normalized.startsWith("/")) return pathname;
  if (pathname === normalized) return "/";
  if (pathname.startsWith(`${normalized}/`)) {
    return pathname.slice(normalized.length);
  }
  return pathname;
}

function parseProjectEntityPath(
  pathname: string,
  url: URL,
  href: string,
  context: ReportLinkContext | undefined,
): ParsedReportLink | undefined {
  const segments = pathname.split("/").filter(Boolean);
  if (segments[0] !== "project") return undefined;

  const rawProjectId = segments[1];
  const section = segments[2];
  if (!rawProjectId || !section) return undefined;

  const projectId = decodeSegment(rawProjectId);
  if (!projectId) return undefined;
  if (context?.projectId && projectId !== context.projectId) return undefined;

  const rest = segments.slice(3);

  if (section === "reports" && rest.length === 2) {
    const reportId = decodeSegment(rest[0]);
    const documentId = decodeSegment(rest[1]);
    if (
      reportId &&
      documentId &&
      context?.reportId &&
      reportId === context.reportId
    ) {
      const hash = url.hash.length > 1 ? url.hash.slice(1) : undefined;
      return { kind: "document", documentId, hash };
    }
    return undefined;
  }

  if (section === "traces" && rest.length === 1) {
    const traceId = decodeSegment(rest[0]);
    if (!traceId || RESERVED_TRACE_SEGMENTS.has(traceId)) return undefined;
    const observationId = url.searchParams.get("observation")?.trim();
    if (observationId) {
      return {
        kind: "observation",
        projectId,
        traceId,
        observationId,
        href,
      };
    }
    return { kind: "trace", projectId, traceId, href };
  }

  if (section === "observations" && rest.length === 0) {
    const observationId = url.searchParams.get("peek")?.trim();
    const traceId = url.searchParams.get("traceId")?.trim();
    if (observationId && traceId) {
      return {
        kind: "observation",
        projectId,
        traceId,
        observationId,
        href,
      };
    }
    return undefined;
  }

  if (section === "sessions" && rest.length === 1) {
    const sessionId = decodeSegment(rest[0]);
    if (!sessionId) return undefined;
    return { kind: "session", projectId, sessionId, href };
  }

  if (section === "prompts" && rest.length >= 1) {
    const decoded = rest.map(decodeSegment);
    if (decoded.some((part) => !part)) return undefined;
    const promptName = (decoded as string[]).join("/");
    if (rest.length === 1 && RESERVED_PROMPT_SEGMENTS.has(promptName)) {
      return undefined;
    }
    return { kind: "prompt", projectId, promptName, href };
  }

  if (section === "skills" && rest.length === 1) {
    const skillRef = decodeSegment(rest[0]);
    if (!skillRef || RESERVED_SKILL_SEGMENTS.has(skillRef)) return undefined;
    return { kind: "skill", projectId, skillRef, href };
  }

  return undefined;
}

export function parseReportLink(
  href: string,
  context?: ReportLinkContext,
): ParsedReportLink {
  const trimmed = href.trim();
  if (!trimmed) return { kind: "unsafe" };

  if (trimmed.startsWith("doc:")) {
    const { target, hash } = splitTargetAndHash(trimmed.slice("doc:".length));
    const queryIndex = target.indexOf("?");
    const rawId = queryIndex === -1 ? target : target.slice(0, queryIndex);
    const decoded = decodeSegment(rawId);
    return {
      kind: "document",
      documentId: decoded ?? rawId,
      hash,
    };
  }

  if (trimmed.startsWith("./")) {
    const { target, hash } = splitTargetAndHash(trimmed.slice(2));
    const queryIndex = target.indexOf("?");
    const rawPath = queryIndex === -1 ? target : target.slice(0, queryIndex);
    if (rawPath.length > 0 && !rawPath.includes("/")) {
      const decoded = decodeSegment(rawPath);
      return {
        kind: "document",
        documentId: decoded ?? rawPath,
        hash,
      };
    }
  }

  try {
    const url = new URL(trimmed, "https://report.invalid");
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      return { kind: "unsafe" };
    }
    const isRelative = url.origin === "https://report.invalid";
    const isSameOrigin =
      context?.origin !== undefined && url.origin === context.origin;
    if (isRelative || isSameOrigin) {
      const strippedPathname = stripBasePathPrefix(
        url.pathname,
        context?.basePath,
      );
      const normalizedHref = `${strippedPathname}${url.search}${url.hash}`;
      const entity = parseProjectEntityPath(
        strippedPathname,
        url,
        normalizedHref,
        context,
      );
      if (entity) return entity;
    }
    return { kind: "external", href: trimmed };
  } catch {
    return { kind: "unsafe" };
  }
}
