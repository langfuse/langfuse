import { describe, expect, it, vi } from "vitest";
import {
  sanitizeAgentsTelemetryPayload,
  sanitizeAgentsTelemetryPersistence,
  sanitizeAgentsTelemetryUrl,
  hasAgentIdentityInUrl,
} from "./agentsTelemetryPrivacy";

const secret = "agent-private-sentinel-8492";
const route = `https://cloud.langfuse.com/project/project-a/agents?agent=${secret}&tab=runs&dateRange=last7Days`;
const scopedRequest = `https://cloud.langfuse.com/api/trpc/events.all,dashboard.executeQuery?batch=1&input=${encodeURIComponent(JSON.stringify({ 0: { json: { projectId: "project-a", agentScope: { name: secret, kind: "runs" } } } }))}`;

describe("agent identity telemetry boundary", () => {
  it("redacts route, nested recorder and scoped request identities while preserving real errors", () => {
    const event = {
      event: "$pageview",
      properties: {
        $current_url: route,
        title: secret,
        $initial_referrer: route,
        nested: { recorder: [{ href: route }, { name: scopedRequest }] },
      },
      request: { url: scopedRequest },
      breadcrumbs: [{ category: "navigation", data: { to: route } }],
      spans: [
        {
          data: { "agentScope.name": secret, "http.status_code": 500 },
          description: `GET ${scopedRequest}`,
        },
      ],
      extra: { agentScope: { name: secret } },
      exception: {
        values: [
          {
            type: "TypeError",
            value: "A real rendering invariant failed",
            stacktrace: {
              frames: [
                {
                  filename: "https://cloud.langfuse.com/_next/static/chunk.js",
                  lineno: 42,
                },
              ],
            },
          },
        ],
      },
    };
    const result = sanitizeAgentsTelemetryPayload(event);
    expect(JSON.stringify(result)).not.toContain(secret);
    expect(result.exception).toEqual(event.exception);
    expect(result.spans[0]?.data["http.status_code"]).toBe(500);
    expect(result.properties.title).toBe("Agents | Langfuse");
    const nested = `https://cloud.langfuse.com/auth/sign-in?callbackUrl=${encodeURIComponent(route)}`;
    expect(
      decodeURIComponent(sanitizeAgentsTelemetryUrl(nested)),
    ).not.toContain(secret);
    const ordinary = {
      message: "A real 500 error",
      request: {
        url: "https://cloud.langfuse.com/api/trpc/events.all?batch=1",
      },
      status: 500,
    };
    expect(sanitizeAgentsTelemetryPayload(ordinary)).toEqual(ordinary);
    for (const nativeRoute of [
      `https://cloud.langfuse.com/project/p?agent=${secret}`,
      `https://cloud.langfuse.com/project/p/traces?agent=${secret}`,
      `https://cloud.langfuse.com/project/p/dashboards/d?agent=${secret}`,
    ]) {
      expect(hasAgentIdentityInUrl(nativeRoute)).toBe(true);
      expect(
        JSON.stringify(
          sanitizeAgentsTelemetryPayload({
            properties: { $current_url: nativeRoute, title: secret },
            breadcrumbs: [{ data: { to: nativeRoute } }],
          }),
        ),
      ).not.toContain(secret);
    }
    expect(hasAgentIdentityInUrl(route)).toBe(true);
    expect(
      hasAgentIdentityInUrl("https://cloud.langfuse.com/project/p/agents"),
    ).toBe(false);
  });

  it("cleans persisted initial and session referrers before flags or later-page events can reuse them", () => {
    const props: Record<string, unknown> = {
      $initial_person_info: { u: route, r: route },
      $client_session_props: {
        sessionId: "session",
        props: { u: route, r: route },
      },
      $stored_person_properties: { $initial_current_url: route },
    };
    const sessionProps: Record<string, unknown> = { $referrer: route };
    const register = vi.fn((update: Record<string, unknown>) =>
      Object.assign(props, update),
    );
    const sessionRegister = vi.fn((update: Record<string, unknown>) =>
      Object.assign(sessionProps, update),
    );
    sanitizeAgentsTelemetryPersistence({
      get_property: (key) => props[key],
      register,
      sessionPersistence: { props: sessionProps, register: sessionRegister },
    });
    expect(JSON.stringify([props, sessionProps])).not.toContain(secret);
    expect(props.$client_session_props).toMatchObject({ sessionId: "session" });
    expect(register).toHaveBeenCalled();
    expect(sessionRegister).toHaveBeenCalled();
  });
});
