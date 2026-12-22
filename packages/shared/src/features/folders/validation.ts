import { type ZodString } from "zod";

/**
 * Helper function to add path validation to a string schema
 * Validates slash usage and trimming for hierarchical names (e.g., folders, prompts)
 */
export const withFolderPathValidation = (schema: ZodString) =>
  schema
    // Trim first so surrounding whitespace cannot hide a leading or
    // trailing slash from the checks below: " /a" used to pass and was
    // then stored as "/a".
    .transform((s) => s.trim())
    .refine((s) => s.length > 0, "Name cannot be empty")
    .refine((s) => !s.startsWith("/"), "Name cannot start with a slash")
    .refine(
      (s) => !s.includes("//"),
      "Name cannot contain consecutive slashes",
    )
    .refine((s) => !s.endsWith("/"), "Name cannot end with a slash")
    .refine(
      (s) => s.split("/").every((segment) => segment.trim().length > 0),
      "Name cannot contain empty path segments",
    );
