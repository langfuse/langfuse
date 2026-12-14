import { z } from "zod";

/**
 * userEmailQuerySchema parses the optional `email` filter, lowercased like
 * stored emails. SCIM can store a userName that is not an email, so only the
 * length is bounded.
 */
export const userEmailQuerySchema = z.object({
  email: z
    .string()
    .min(1)
    .max(320)
    .transform((email) => email.toLowerCase())
    .optional(),
});
