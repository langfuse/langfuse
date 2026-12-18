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

  it("rewrites generic FORBIDDEN messages when forbiddenMessage is provided", () => {
    const forbiddenError = new TRPCClientError(
      "Forbidden, user does not have access to this resource or action",
      {
        result: {
          error: {
            code: -32003,
            message:
              "Forbidden, user does not have access to this resource or action",
            data: { code: "FORBIDDEN", httpStatus: 403 },
          },
        },
      },
    );

    expect(
      formatActionError(forbiddenError, FALLBACK, {
        forbiddenMessage: "You don't have permission to remove this member.",
      }),
    ).toBe("You don't have permission to remove this member.");
  });
});
