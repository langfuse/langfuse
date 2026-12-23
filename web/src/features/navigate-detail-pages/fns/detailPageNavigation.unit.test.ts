// @vitest-environment node

import { describe, expect, it } from "vitest";

import { detailPageNavigation } from "@/src/features/navigate-detail-pages/fns/detailPageNavigation";

const PEEK_HREF =
  "/project/p1/observations?peek=obs-b&traceId=trace-1&timestamp=2024-01-15T12%3A30%3A00.000Z";

describe("detailPageNavigation", () => {
  it("stays on the page when J/K moves to the next peeked observation", () => {
    expect(
      detailPageNavigation(
        "/project/p1/observations?peek=obs-a&traceId=trace-1&timestamp=2024-01-15T00%3A00%3A00.000Z",
        PEEK_HREF,
      ),
    ).toEqual({
      href: PEEK_HREF,
      shallow: true,
      scroll: false,
    });
  });

  it("loads a different detail page when the pathname changes", () => {
    const href =
      "/project/p1/traces/trace-b?timestamp=2024-01-15T12%3A30%3A00.000Z";

    expect(
      detailPageNavigation(
        "/project/p1/traces/trace-a?timestamp=2024-01-15T00%3A00%3A00.000Z",
        href,
      ),
    ).toEqual({
      href,
      shallow: false,
      scroll: true,
    });
  });
});
