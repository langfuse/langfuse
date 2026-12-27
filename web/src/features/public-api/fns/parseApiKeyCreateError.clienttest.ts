import { TRPCClientError } from "@trpc/client";
import { describe, expect, it } from "vitest";

import { FUTURE_EXPIRATION_ERROR } from "@/src/features/public-api/constants/apiKeyCreateErrors";
import { parseApiKeyCreateError } from "./parseApiKeyCreateError";

describe("parseApiKeyCreateError", () => {
  it("routes Zod issue-list expiresAt errors to the expiration field in plain language", () => {
    const error = new TRPCClientError(
      JSON.stringify([
        {
          path: ["expiresAt"],
          message: "Expiration date must be in the future",
        },
      ]),
    );

    expect(parseApiKeyCreateError(error)).toEqual({
      expirationError: FUTURE_EXPIRATION_ERROR,
      nameError: null,
      formError: null,
    });
  });

  it("routes flattened zodError fieldErrors for expiresAt and name to their fields", () => {
    const error = new TRPCClientError("Validation failed", {
      result: {
        error: {
          code: -32600,
          message: "Validation failed",
          data: {
            code: "BAD_REQUEST",
            httpStatus: 400,
            zodError: {
              formErrors: [],
              fieldErrors: {
                expiresAt: ["Expiration date must be in the future"],
                name: ["Name cannot contain HTML"],
              },
            },
          },
        },
      },
    });

    expect(parseApiKeyCreateError(error)).toEqual({
      expirationError: FUTURE_EXPIRATION_ERROR,
      nameError: "Name cannot contain HTML.",
      formError: null,
    });
  });

  it("rewrites generic FORBIDDEN messages into plain-language form errors", () => {
    const error = new TRPCClientError(
      "Forbidden, user does not have access to this resource or action",
      {
        result: {
          error: {
            code: -32003,
            message:
              "Forbidden, user does not have access to this resource or action",
            data: {
              code: "FORBIDDEN",
              httpStatus: 403,
            },
          },
        },
      },
    );

    expect(parseApiKeyCreateError(error)).toEqual({
      expirationError: null,
      nameError: null,
      formError: "You don't have permission to create API keys.",
    });
  });
});
