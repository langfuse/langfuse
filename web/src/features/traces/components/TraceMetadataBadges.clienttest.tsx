// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import {
  EnvironmentBadge,
  SessionBadge,
  TargetSessionBadge,
  TargetTraceBadge,
  UserIdBadge,
} from "./TraceMetadataBadges";

describe("TraceMetadataBadges session replay privacy", () => {
  it("blocks trace identifiers from PostHog session recordings", () => {
    render(
      <>
        <SessionBadge sessionId="customer-session" projectId="project" />
        <UserIdBadge userId="customer-user" projectId="project" />
        <TargetTraceBadge targetTraceId="target-trace" projectId="project" />
        <TargetSessionBadge
          targetSessionId="target-session"
          projectId="project"
        />
        <EnvironmentBadge environment="production" />
      </>,
    );

    expect(screen.getByTitle("customer-session").closest("a")).toHaveClass(
      "ph-no-capture",
    );
    expect(screen.getByText("customer-user").closest("a")).toHaveClass(
      "ph-no-capture",
    );
    expect(screen.getByText("target-trace").closest("a")).toHaveClass(
      "ph-no-capture",
    );
    expect(screen.getByText("target-session").closest("a")).toHaveClass(
      "ph-no-capture",
    );
  });
});
