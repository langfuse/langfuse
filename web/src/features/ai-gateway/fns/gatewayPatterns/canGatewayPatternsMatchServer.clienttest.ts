import { describe, expect, it } from "vitest";

import { canGatewayPatternsMatchServer } from "@/src/features/ai-gateway/fns/gatewayPatterns/canGatewayPatternsMatchServer";

describe("canGatewayPatternsMatchServer", () => {
  it("fails closed for empty or exclude-only pattern lists", () => {
    expect(canGatewayPatternsMatchServer([], "github")).toBe(false);
    expect(canGatewayPatternsMatchServer(["-*:delete_*"], "github")).toBe(
      false,
    );
  });

  it("matches server wildcards, explicit tool patterns, and global wildcards", () => {
    expect(canGatewayPatternsMatchServer(["*"], "github")).toBe(true);
    expect(canGatewayPatternsMatchServer(["github:*"], "github")).toBe(true);
    expect(canGatewayPatternsMatchServer(["github:create_*"], "github")).toBe(
      true,
    );
    expect(canGatewayPatternsMatchServer(["linear:*"], "github")).toBe(false);
    expect(canGatewayPatternsMatchServer(["*:read_*"], "github")).toBe(true);
  });

  it("denies a server when excluded by -<server>:* or -* while allowing partial tool exclusions", () => {
    expect(canGatewayPatternsMatchServer(["*", "-github:*"], "github")).toBe(
      false,
    );
    expect(canGatewayPatternsMatchServer(["*", "-github:*"], "linear")).toBe(
      true,
    );
    expect(
      canGatewayPatternsMatchServer(["linear:*", "-*:delete_*"], "linear"),
    ).toBe(true);
  });
});
