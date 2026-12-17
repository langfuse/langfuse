import { TRPCClientError } from "@trpc/client";
import { describe, expect, it } from "vitest";
import { TrpcNonJsonResponseError } from "@/src/utils/trpcResponseParseError";
import { formatActionError } from "./formatActionError";

const FALLBACK = "Couldn't save view. Try again.";

describe("formatActionError", () => {
  it("falls back for non-JSON tRPC transport errors instead of exposing internal text", () => {
    const wrapped = TRPCClientError.from(new TrpcNonJsonResponseError(502));
    expect(formatActionError(wrapped, FALLBACK)).toBe(FALLBACK);
    expect(formatActionError(new TrpcNonJsonResponseError(504), FALLBACK)).toBe(
      FALLBACK,
    );
  });

  it("formats tRPC Zod validation errors into readable messages", () => {
    const zodError = new TRPCClientError(
      JSON.stringify([
        { path: ["name"], message: "Name must be at least 1 character" },
      ]),
    );
    expect(formatActionError(zodError, FALLBACK)).toBe(
      "name: Name must be at least 1 character",
    );
  });

  it("falls back for bare tRPC error codes and returns readable messages otherwise", () => {
    const bareCode = new TRPCClientError("FORBIDDEN", {
      result: { error: { data: { code: "FORBIDDEN" } } },
    });
    expect(formatActionError(bareCode, FALLBACK)).toBe(FALLBACK);
    expect(
      formatActionError(new Error("View name already exists."), FALLBACK),
    ).toBe("View name already exists.");
  });
});
