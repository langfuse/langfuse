import { z } from "zod";

import { describeZodIssue } from "@/src/features/form-validation/validationIssues";

/**
 * Replaces Zod's built-in English for common checks ("Too small: expected
 * string to have >=1 characters") with plain language. Messages set on a
 * schema, such as `.min(3, "…")`, still take precedence.
 */
export const friendlyZodErrorMap: z.core.$ZodErrorMap = (issue) =>
  describeZodIssue(issue);

/**
 * Installs {@link friendlyZodErrorMap} for Zod parsing in the browser. The
 * server keeps Zod's defaults: its messages are part of API error responses.
 */
export function installFriendlyZodErrorMap() {
  if (typeof window === "undefined") return;
  z.config({ customError: friendlyZodErrorMap });
}
