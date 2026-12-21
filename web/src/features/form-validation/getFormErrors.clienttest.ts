import { TRPCClientError } from "@trpc/client";
import has from "lodash/has";
import { type FieldPath } from "react-hook-form";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { getFormErrors } from "./getFormErrors";

const FALLBACK = "Couldn't save. Try again.";

const formValues = {
  name: "",
  chatPrompt: [{ role: "user", content: "" }],
  filter: [{ column: "name", value: "" }],
  categories: [
    { label: "Good", value: 1 },
    { label: "", value: 2 },
  ],
};
type FormValues = typeof formValues;

const isField = (name: string): name is FieldPath<FormValues> =>
  has(formValues, name);

const makeTrpcError = (message: string, code: string) =>
  new TRPCClientError(message, {
    result: { error: { message, code: -32600, data: { code } } },
  });

function makeServerValidationError(schema: z.ZodType, input: unknown) {
  const result = schema.safeParse(input);
  if (result.success) throw new Error("Expected the input to be invalid");
  return makeTrpcError(result.error.message, "BAD_REQUEST");
}

describe("getFormErrors", () => {
  it("puts each validation issue on the rendered field that edits it and the rest in the form-level error", () => {
    const serverInput = z.object({
      projectId: z.string(),
      newName: z.string().min(3),
      prompt: z.array(z.object({ content: z.string().min(1) })),
      filter: z.array(z.object({ value: z.string().min(1) })),
      categories: z.array(z.object({ label: z.string().min(1) })),
      labels: z.array(z.string()).max(1),
    });

    const error = makeServerValidationError(serverInput, {
      newName: "ab",
      prompt: [{ content: "" }],
      filter: [{ value: "" }],
      categories: [{ label: "Good" }, { label: "" }],
      labels: ["production", "latest"],
    });

    expect(
      getFormErrors<FormValues>(error, {
        fallback: FALLBACK,
        isField,
        fieldPaths: { newName: "name", prompt: "chatPrompt", labels: null },
      }),
    ).toEqual({
      fieldErrors: [
        { name: "name", message: "Enter at least 3 characters." },
        { name: "chatPrompt", message: "Content: This field is required." },
        { name: "filter", message: "Value: This field is required." },
        { name: "categories", message: "Label: This field is required." },
      ],
      formError:
        "Project ID: This field is required.\nLabels: Add no more than 1 item.",
      summary: [
        "Project ID: This field is required.",
        "New name: Enter at least 3 characters.",
        "Prompt content: This field is required.",
        "Filter value: This field is required.",
        "Categories label: This field is required.",
        "Labels: Add no more than 1 item.",
      ].join("\n"),
    });
  });

  it("keeps the first issue for a field", () => {
    const serverInput = z.object({
      name: z
        .string()
        .min(3)
        .regex(/^[a-z]+$/, "Use lowercase letters only"),
    });

    const error = makeServerValidationError(serverInput, { name: "A" });

    expect(
      getFormErrors<FormValues>(error, { fallback: FALLBACK, isField })
        .fieldErrors,
    ).toEqual([{ name: "name", message: "Enter at least 3 characters." }]);
  });

  it("shows a conflict on the conflict field when the form names one", () => {
    const message =
      "A project with this name already exists in your organization";

    expect(
      getFormErrors<FormValues>(makeTrpcError(message, "CONFLICT"), {
        fallback: FALLBACK,
        isField,
        conflictField: "name",
      }),
    ).toEqual({
      fieldErrors: [{ name: "name", message }],
      formError: null,
      summary: message,
    });
  });

  it("shows other failures as a readable form-level error, never raw data", () => {
    const options = { fallback: FALLBACK, isField };

    expect(
      getFormErrors<FormValues>(
        makeTrpcError("A prompt with this name already exists", "CONFLICT"),
        options,
      ),
    ).toEqual({
      fieldErrors: [],
      formError: "A prompt with this name already exists",
      summary: "A prompt with this name already exists",
    });
    expect(
      getFormErrors<FormValues>(
        makeTrpcError("Internal error", "INTERNAL_SERVER_ERROR"),
        options,
      ).formError,
    ).toBe(FALLBACK);
    expect(
      getFormErrors<FormValues>(
        makeTrpcError('{"detail":"upstream rejected"}', "BAD_REQUEST"),
        options,
      ).formError,
    ).toBe(FALLBACK);
  });
});
