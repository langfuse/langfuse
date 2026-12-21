import { TRPCClientError } from "@trpc/client";
import { CreateSkillVersionBodySchema } from "@langfuse/shared";
import { describe, expect, it } from "vitest";
import { formatInlineActionError } from "./formatInlineActionError";

const FALLBACK = "Couldn't save the alert. Try again.";

const makeTrpcError = (message: string, code?: string, zodError?: unknown) =>
  new TRPCClientError(message, {
    result: {
      error: {
        message,
        code: -32603,
        data:
          code || zodError !== undefined
            ? {
                ...(code ? { code } : {}),
                ...(zodError !== undefined ? { zodError } : {}),
              }
            : undefined,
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

  it("maps generic FORBIDDEN errors to plain permission copy while keeping specific reasons", () => {
    expect(
      formatInlineActionError(
        makeTrpcError("Forbidden: missing scope", "FORBIDDEN"),
        FALLBACK,
      ),
    ).toBe("You don't have permission to do that.");
    expect(
      formatInlineActionError(
        makeTrpcError(
          "User does not have access to this resource or action",
          "FORBIDDEN",
        ),
        FALLBACK,
      ),
    ).toBe("You don't have permission to do that.");
    expect(
      formatInlineActionError(
        makeTrpcError(
          "Unauthorized, user does not have access to entitlement: prompt-protected-labels",
          "FORBIDDEN",
        ),
        FALLBACK,
      ),
    ).toBe("You don't have permission to do that.");
    expect(
      formatInlineActionError(
        makeTrpcError(
          "You do not have permission to mutate protected skill labels: production, staging",
          "FORBIDDEN",
        ),
        FALLBACK,
      ),
    ).toBe(
      "You do not have permission to mutate protected skill labels: production, staging",
    );
  });

  it("falls back on raw status titles and opaque JSON payloads", () => {
    expect(formatInlineActionError(new Error("Not Found"), FALLBACK)).toBe(
      FALLBACK,
    );
    expect(
      formatInlineActionError(new Error('[{"code":"too_small"}]'), FALLBACK),
    ).toBe(FALLBACK);
    expect(
      formatInlineActionError(new Error('{"detail":"rejected"}'), FALLBACK),
    ).toBe(FALLBACK);
  });

  it("surfaces client-side ZodError validation issues without falling back to retry copy", () => {
    let thrown: unknown;
    try {
      CreateSkillVersionBodySchema.parse({
        files: [{ path: "SKILL.md", content: "# Skill" }],
        commitMessage: "a".repeat(501),
      });
    } catch (error) {
      thrown = error;
    }

    const formatted = formatInlineActionError(
      thrown,
      "Couldn't save the skill version. Try again.",
    );
    expect(formatted).toContain("Commit message:");
    expect(formatted).toContain("500");
    expect(formatted).not.toContain("Try again");
  });

  it("surfaces tRPC Zod validation issues from JSON and flattened payloads", () => {
    const jsonZodError = makeTrpcError(
      JSON.stringify([
        {
          code: "too_big",
          maximum: 50,
          origin: "array",
          inclusive: true,
          path: ["tags"],
          message: "Too big: expected array to have <=50 items",
        },
      ]),
      "BAD_REQUEST",
    );

    expect(
      formatInlineActionError(
        jsonZodError,
        "Couldn't update the tags. Try again.",
      ),
    ).toBe("Tags: Add no more than 50 items.");

    const flattenedZodError = makeTrpcError("Invalid input", "BAD_REQUEST", {
      formErrors: [],
      fieldErrors: {
        labels: ["The 'latest' label is managed by Langfuse"],
      },
    });

    expect(
      formatInlineActionError(
        flattenedZodError,
        "Couldn't update the labels. Try again.",
      ),
    ).toBe("Labels: The 'latest' label is managed by Langfuse");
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
