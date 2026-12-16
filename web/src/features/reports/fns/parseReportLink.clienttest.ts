import { describe, expect, it } from "vitest";
import { parseReportLink } from "./parseReportLink";

const context = {
  projectId: "proj-1",
  reportId: "rep-1",
  origin: "https://cloud.langfuse.com",
};

describe("parseReportLink", () => {
  it("parses cross-document link formats", () => {
    expect(parseReportLink("doc:issue-2", context)).toEqual({
      kind: "document",
      documentId: "issue-2",
      hash: undefined,
    });
    expect(parseReportLink("doc:issue-2#evidence", context)).toEqual({
      kind: "document",
      documentId: "issue-2",
      hash: "evidence",
    });
    expect(parseReportLink("./issue-3#summary", context)).toEqual({
      kind: "document",
      documentId: "issue-3",
      hash: "summary",
    });
    expect(
      parseReportLink("/project/proj-1/reports/rep-1/issue-4#top", context),
    ).toEqual({
      kind: "document",
      documentId: "issue-4",
      hash: "top",
    });
  });

  it("parses project entity links for traces, observations, sessions, prompts, and skills", () => {
    expect(
      parseReportLink("/project/proj-1/traces/trace-123", context),
    ).toEqual({
      kind: "trace",
      projectId: "proj-1",
      traceId: "trace-123",
      href: "/project/proj-1/traces/trace-123",
    });
    expect(
      parseReportLink(
        "https://cloud.langfuse.com/project/proj-1/traces/trace-123?observation=obs-456",
        context,
      ),
    ).toEqual({
      kind: "observation",
      projectId: "proj-1",
      traceId: "trace-123",
      observationId: "obs-456",
      href: "/project/proj-1/traces/trace-123?observation=obs-456",
    });
    expect(
      parseReportLink(
        "/project/proj-1/observations?peek=obs-789&traceId=trace-123",
        context,
      ),
    ).toEqual({
      kind: "observation",
      projectId: "proj-1",
      traceId: "trace-123",
      observationId: "obs-789",
      href: "/project/proj-1/observations?peek=obs-789&traceId=trace-123",
    });
    expect(parseReportLink("/project/proj-1/sessions/sess-1", context)).toEqual(
      {
        kind: "session",
        projectId: "proj-1",
        sessionId: "sess-1",
        href: "/project/proj-1/sessions/sess-1",
      },
    );
    expect(
      parseReportLink("/project/proj-1/prompts/support%2Frefund-v2", context),
    ).toEqual({
      kind: "prompt",
      projectId: "proj-1",
      promptName: "support/refund-v2",
      href: "/project/proj-1/prompts/support%2Frefund-v2",
    });
    expect(
      parseReportLink("/project/proj-1/skills/triage-skill", context),
    ).toEqual({
      kind: "skill",
      projectId: "proj-1",
      skillRef: "triage-skill",
      href: "/project/proj-1/skills/triage-skill",
    });
  });

  it("keeps other projects, reserved paths, and external URLs as external, and rejects unsafe schemes", () => {
    expect(
      parseReportLink("/project/other-proj/traces/trace-123", context),
    ).toEqual({
      kind: "external",
      href: "/project/other-proj/traces/trace-123",
    });
    expect(parseReportLink("/project/proj-1/prompts/new", context)).toEqual({
      kind: "external",
      href: "/project/proj-1/prompts/new",
    });
    expect(parseReportLink("https://example.com/docs", context)).toEqual({
      kind: "external",
      href: "https://example.com/docs",
    });
    expect(
      parseReportLink(
        "https://attacker.example/project/proj-1/prompts/support",
        context,
      ),
    ).toEqual({
      kind: "external",
      href: "https://attacker.example/project/proj-1/prompts/support",
    });
    expect(parseReportLink("javascript:alert(1)", context)).toEqual({
      kind: "unsafe",
    });
  });

  it("strips configured basePath from same-origin and root-relative URLs without double-prefixing", () => {
    const basePathContext = {
      ...context,
      basePath: "/langfuse",
    };

    expect(
      parseReportLink(
        "https://cloud.langfuse.com/langfuse/project/proj-1/traces/trace-123",
        basePathContext,
      ),
    ).toEqual({
      kind: "trace",
      projectId: "proj-1",
      traceId: "trace-123",
      href: "/project/proj-1/traces/trace-123",
    });
    expect(
      parseReportLink(
        "https://cloud.langfuse.com/langfuse/project/proj-1/traces/trace-123?observation=obs-456#span",
        basePathContext,
      ),
    ).toEqual({
      kind: "observation",
      projectId: "proj-1",
      traceId: "trace-123",
      observationId: "obs-456",
      href: "/project/proj-1/traces/trace-123?observation=obs-456#span",
    });
    expect(
      parseReportLink(
        "/langfuse/project/proj-1/sessions/sess-1",
        basePathContext,
      ),
    ).toEqual({
      kind: "session",
      projectId: "proj-1",
      sessionId: "sess-1",
      href: "/project/proj-1/sessions/sess-1",
    });
    expect(
      parseReportLink(
        "https://cloud.langfuse.com/langfuse/project/proj-1/prompts/support%2Frefund-v2",
        basePathContext,
      ),
    ).toEqual({
      kind: "prompt",
      projectId: "proj-1",
      promptName: "support/refund-v2",
      href: "/project/proj-1/prompts/support%2Frefund-v2",
    });
    expect(
      parseReportLink(
        "https://cloud.langfuse.com/langfuse/project/proj-1/skills/triage-skill",
        basePathContext,
      ),
    ).toEqual({
      kind: "skill",
      projectId: "proj-1",
      skillRef: "triage-skill",
      href: "/project/proj-1/skills/triage-skill",
    });
    expect(
      parseReportLink(
        "https://cloud.langfuse.com/langfuse/project/proj-1/reports/rep-1/issue-4#top",
        basePathContext,
      ),
    ).toEqual({
      kind: "document",
      documentId: "issue-4",
      hash: "top",
    });
    expect(
      parseReportLink(
        "https://cloud.langfuse.com/langfuse-other/project/proj-1/traces/trace-123",
        basePathContext,
      ),
    ).toEqual({
      kind: "external",
      href: "https://cloud.langfuse.com/langfuse-other/project/proj-1/traces/trace-123",
    });
  });
});
