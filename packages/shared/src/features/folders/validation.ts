import { type ZodString } from "zod";

/**
 * Helper function to add path validation to a string schema
 * Validates slash usage and trimming for hierarchical names (e.g., folders, prompts)
 */
export const withFolderPathValidation = (schema: ZodString) =>
  schema
    // Trim first so surrounding whitespace cannot hide a leading or trailing slash
    .trim()
    .min(1, "Name cannot be empty")
    // These let an empty name through, so it only gets the error above
    .regex(/^(?!\/)/, "Name cannot start with a slash")
    .regex(/^(?!.*\/\/)/, "Name cannot contain consecutive slashes")
    .regex(/^(.*[^/])?$/, "Name cannot end with a slash");
