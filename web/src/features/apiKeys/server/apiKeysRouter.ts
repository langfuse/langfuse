import * as z from "zod";

import { StringNoHTML } from "@langfuse/shared";

import {
  deleteApiKey,
  updateApiKey,
} from "@/src/features/apiKeys/server/apiKeyService";
import {
  createTRPCRouter,
  protectedOrganizationProcedure,
} from "@/src/server/api/trpc";

/** apiKeysRouter manages the organization's user, project, and organization api keys */
export const apiKeysRouter = createTRPCRouter({
  update: protectedOrganizationProcedure
    .input(
      z.discriminatedUnion("scope", [
        z.object({
          scope: z.literal("PROJECT"),
          orgId: z.string(),
          projectId: z.string(),
          id: z.string(),
          name: StringNoHTML,
        }),
        z.object({
          scope: z.literal("ORGANIZATION"),
          orgId: z.string(),
          id: z.string(),
          name: StringNoHTML,
        }),
        z.object({
          scope: z.literal("USER"),
          orgId: z.string(),
          userId: z.string(),
          id: z.string(),
          name: StringNoHTML,
        }),
      ]),
    )
    .mutation(updateApiKey),
  delete: protectedOrganizationProcedure
    .input(
      z.discriminatedUnion("scope", [
        z.object({
          scope: z.literal("PROJECT"),
          orgId: z.string(),
          projectId: z.string(),
          id: z.string(),
        }),
        z.object({
          scope: z.literal("ORGANIZATION"),
          orgId: z.string(),
          id: z.string(),
        }),
        z.object({
          scope: z.literal("USER"),
          orgId: z.string(),
          userId: z.string(),
          id: z.string(),
        }),
      ]),
    )
    .mutation(deleteApiKey),
});
