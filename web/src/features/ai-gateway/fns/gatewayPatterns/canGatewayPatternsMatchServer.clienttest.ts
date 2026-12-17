import { describe, expect, it } from "vitest";

import { canGatewayPatternsMatchServer } from "@/src/features/ai-gateway/fns/gatewayPatterns/canGatewayPatternsMatchServer";

describe("canGatewayPatternsMatchServer", () => {
  it("fails closed for empty or exclude-only pattern lists", () => {
    expect(
      canGatewayPatternsMatchServer({ includes: [], excludes: [] }, "github"),
    ).toBe(false);
    expect(
      canGatewayPatternsMatchServer(
        { includes: [], excludes: ["*:delete_*"] },
        "github",
      ),
    ).toBe(false);
  });

  it("matches server wildcards, explicit tool patterns, and global wildcards", () => {
    expect(
      canGatewayPatternsMatchServer(
        { includes: ["*"], excludes: [] },
        "github",
      ),
    ).toBe(true);
    expect(
      canGatewayPatternsMatchServer(
        { includes: ["github:*"], excludes: [] },
        "github",
      ),
    ).toBe(true);
    expect(
      canGatewayPatternsMatchServer(
        { includes: ["github:create_*"], excludes: [] },
        "github",
      ),
    ).toBe(true);
    expect(
      canGatewayPatternsMatchServer(
        { includes: ["linear:*"], excludes: [] },
        "github",
      ),
    ).toBe(false);
    expect(
      canGatewayPatternsMatchServer(
        { includes: ["*:read_*"], excludes: [] },
        "github",
      ),
    ).toBe(true);
  });

  it("denies a server when excluded by -<server>:* or -* while allowing partial tool exclusions", () => {
    expect(
      canGatewayPatternsMatchServer(
        { includes: ["*"], excludes: ["github:*"] },
        "github",
      ),
    ).toBe(false);
    expect(
      canGatewayPatternsMatchServer(
        { includes: ["*"], excludes: ["github:*"] },
        "linear",
      ),
    ).toBe(true);
    expect(
      canGatewayPatternsMatchServer(
        { includes: ["linear:*"], excludes: ["*:delete_*"] },
        "linear",
      ),
    ).toBe(true);
  });
});
