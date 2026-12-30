import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";

import { installFriendlyZodErrorMap } from "./friendlyZodErrorMap";

const firstMessage = (schema: z.ZodType, input: unknown) =>
  schema.safeParse(input).error?.issues[0]?.message;

describe("installFriendlyZodErrorMap", () => {
  beforeAll(() => installFriendlyZodErrorMap());
  afterAll(() => z.config({ customError: undefined }));

  it("replaces Zod's built-in English with plain language", () => {
    expect(firstMessage(z.string().min(1), "")).toBe("This field is required.");
    expect(firstMessage(z.string().max(60), "x".repeat(61))).toBe(
      "Enter at most 60 characters.",
    );
    expect(firstMessage(z.object({ name: z.string() }), {})).toBe(
      "This field is required.",
    );
  });

  it("leaves messages written by the schema and checks it cannot improve", () => {
    expect(firstMessage(z.string().min(3, "Must have at least 3"), "a")).toBe(
      "Must have at least 3",
    );
    expect(firstMessage(z.string(), 42)).toBe(
      "Invalid input: expected string, received number",
    );
    expect(firstMessage(z.email(), "notanemail")).toBe("Invalid email address");
  });
});
