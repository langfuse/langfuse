import { TRPCClientError } from "@trpc/client";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import {
  formatValidationFieldLabel,
  formatValidationIssueLine,
  getValidationIssues,
  isSerializedData,
} from "./validationIssues";

/** The error a tRPC client receives when the procedure's input schema rejects `input`. */
function makeTrpcInputValidationError(schema: z.ZodType, input: unknown) {
  const result = schema.safeParse(input);
  if (result.success) throw new Error("Expected the input to be invalid");
  const message = result.error.message;
  return new TRPCClientError(message, {
    result: {
      error: {
        message,
        code: -32600,
        data: {
          code: "BAD_REQUEST",
          httpStatus: 400,
          zodError: z.flattenError(result.error),
        },
      },
    },
  });
}

describe("getValidationIssues", () => {
  it("turns the raw Zod issue list from a failed submit into readable field messages", () => {
    const rawIssueList =
      '[{"origin":"string","code":"too_small","minimum":1,"inclusive":true,"path":["scoreName"],"message":"Too small: expected string to have >=1 characters"}]';

    expect(getValidationIssues(new TRPCClientError(rawIssueList))).toEqual([
      { path: ["scoreName"], message: "This field is required." },
    ]);
  });

  it("describes Zod's built-in checks in plain language", () => {
    const schema = z.object({
      requiredText: z.string().min(1),
      shortText: z.string().min(3),
      longText: z.string().max(5),
      sampling: z.number().gt(0).lte(1),
      delay: z.number().gte(0),
      tags: z.array(z.string()).max(2),
      emails: z.array(z.string()).min(1),
      email: z.email(),
      website: z.url(),
      dataType: z.enum(["NUMERIC", "TEXT"]),
      missing: z.string(),
      count: z.coerce.number(),
    });

    const error = makeTrpcInputValidationError(schema, {
      requiredText: "",
      shortText: "ab",
      longText: "abcdef",
      sampling: 0,
      delay: -1,
      tags: ["a", "b", "c"],
      emails: [],
      email: "not-an-email",
      website: "not a url",
      dataType: "DATE",
      count: "abc",
    });

    expect(getValidationIssues(error)).toEqual([
      { path: ["requiredText"], message: "This field is required." },
      { path: ["shortText"], message: "Enter at least 3 characters." },
      { path: ["longText"], message: "Enter at most 5 characters." },
      { path: ["sampling"], message: "Enter a number greater than 0." },
      { path: ["delay"], message: "Enter a number of 0 or more." },
      { path: ["tags"], message: "Add no more than 2 items." },
      { path: ["emails"], message: "Add at least one item." },
      { path: ["email"], message: "Enter a valid email address." },
      { path: ["website"], message: "Enter a valid URL." },
      { path: ["dataType"], message: "Select one of the available options." },
      { path: ["missing"], message: "This field is required." },
      { path: ["count"], message: "Enter a number." },
    ]);
  });

  it("keeps messages written by the schema", () => {
    const schema = z
      .object({
        name: z.string().min(3, "Must have at least 3 characters"),
        minValue: z.number(),
        maxValue: z.number(),
      })
      .refine((value) => value.maxValue > value.minValue, {
        message: "Maximum value must be greater than Minimum value",
        path: ["maxValue"],
      });

    const error = makeTrpcInputValidationError(schema, {
      name: "ab",
      minValue: 2,
      maxValue: 1,
    });

    expect(getValidationIssues(error)).toEqual([
      { path: ["name"], message: "Must have at least 3 characters" },
      {
        path: ["maxValue"],
        message: "Maximum value must be greater than Minimum value",
      },
    ]);
  });

  it("reads the flattened zodError when the message is not an issue list", () => {
    const error = new TRPCClientError("Invalid input", {
      result: {
        error: {
          message: "Invalid input",
          code: -32600,
          data: {
            code: "BAD_REQUEST",
            zodError: {
              formErrors: ["Invalid input"],
              fieldErrors: {
                name: ["Too small: expected string to have >=3 characters"],
              },
            },
          },
        },
      },
    });

    expect(getValidationIssues(error)).toEqual([
      { path: ["name"], message: "Enter at least 3 characters." },
      { path: [], message: "Enter a valid value." },
    ]);
  });

  it("reports the issues of the union branch the input most nearly matched", () => {
    const createPromptInput = z.union([
      z.object({ type: z.literal("text"), prompt: z.string() }),
      z.object({
        type: z.literal("chat"),
        prompt: z.array(z.object({ role: z.string(), content: z.string() })),
      }),
    ]);

    expect(
      getValidationIssues(
        makeTrpcInputValidationError(createPromptInput, {
          type: "chat",
          prompt: [{ role: "user" }],
        }),
      ),
    ).toEqual([
      { path: ["prompt", 0, "content"], message: "This field is required." },
    ]);
    expect(
      getValidationIssues(
        makeTrpcInputValidationError(createPromptInput, {
          type: "chat",
          prompt: "Hello",
        }),
      ),
    ).toEqual([{ path: ["prompt"], message: "Enter a valid value." }]);
  });

  it("reads a ZodError thrown by client-side parsing", () => {
    const result = z.object({ label: z.string().min(1) }).safeParse({
      label: "",
    });

    expect(getValidationIssues(result.error)).toEqual([
      { path: ["label"], message: "This field is required." },
    ]);
  });

  it("returns null for failures that are not validation errors", () => {
    const conflict = new TRPCClientError(
      "A prompt with this name already exists",
      {
        result: {
          error: {
            message: "A prompt with this name already exists",
            code: -32009,
            data: { code: "CONFLICT", httpStatus: 409 },
          },
        },
      },
    );

    expect(getValidationIssues(conflict)).toBeNull();
    expect(getValidationIssues(new Error('["not", "issues"]'))).toBeNull();
    expect(getValidationIssues("Too small")).toBeNull();
  });
});

describe("formatValidationIssueLine", () => {
  it("labels the message with a readable field name unless the message already names it", () => {
    expect(
      formatValidationIssueLine({
        path: ["config", "scoreName"],
        message: "This field is required.",
      }),
    ).toBe("Config score name: This field is required.");
    expect(
      formatValidationIssueLine({
        path: ["name"],
        message: "Name cannot contain HTML",
      }),
    ).toBe("Name cannot contain HTML");
    expect(
      formatValidationIssueLine({ path: [], message: "Enter a valid value." }),
    ).toBe("Enter a valid value.");
  });
});

describe("formatValidationFieldLabel", () => {
  it("writes paths as sentence-case labels, skipping list indexes", () => {
    expect(formatValidationFieldLabel(["projectId"])).toBe("Project ID");
    expect(formatValidationFieldLabel(["categories", 1, "label"])).toBe(
      "Categories label",
    );
    expect(formatValidationFieldLabel(["llm_api_key", "baseURL"])).toBe(
      "LLM API key base URL",
    );
  });
});

describe("isSerializedData", () => {
  it("flags JSON arrays and objects but not prose", () => {
    expect(isSerializedData(' [{"code":"too_small"}] ')).toBe(true);
    expect(isSerializedData('{"message":"x"}')).toBe(true);
    expect(isSerializedData("Name [optional] is too long")).toBe(false);
  });
});
