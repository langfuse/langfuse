import { TRPCClientError } from "@trpc/client";
import { describe, expect, it } from "vitest";
import { formatInlineActionError } from "./formatInlineActionError";

const FALLBACK = "Couldn't save the alert. Try again.";

const makeTrpcError = (message: string, code?: string) =>
  new TRPCClientError(message, {
    result: {
      error: {
        message,
        code: -32603,
        data: code ? { code } : undefined,
      },
    },
  });

describe("formatInlineActionError", () => {
  it("falls back on non-Error values and opaque tRPC failures", () => {
    expect(formatInlineActionError("boom", FALLBACK)).toBe(FALLBACK);
    expect(
      formatInlineActionError(
        makeTrpcError("Database connection lost", "INTERNAL_SERVER_ERROR"),
        FALLBACK,
      ),
    ).toBe(FALLBACK);
    expect(
      formatInlineActionError(
        makeTrpcError("Unable to transform response from server"),
        FALLBACK,
      ),
    ).toBe(FALLBACK);
  });

  it("maps FORBIDDEN to plain permission copy without saying Forbidden", () => {
    expect(
      formatInlineActionError(
        makeTrpcError("Forbidden: missing scope", "FORBIDDEN"),
        FALLBACK,
      ),
    ).toBe("You don't have permission to do that.");
  });

  it("falls back on raw status titles and Zod JSON payloads", () => {
    expect(formatInlineActionError(new Error("Not Found"), FALLBACK)).toBe(
      FALLBACK,
    );
    expect(
      formatInlineActionError(
        new Error('[{"code":"too_small","message":"Required"}]'),
        FALLBACK,
      ),
    ).toBe(FALLBACK);
  });

  it("preserves actionable domain error messages", () => {
    expect(
      formatInlineActionError(
        makeTrpcError("A skill with this name already exists.", "CONFLICT"),
        FALLBACK,
      ),
    ).toBe("A skill with this name already exists.");
  });
});
