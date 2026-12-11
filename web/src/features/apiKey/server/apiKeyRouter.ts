import { z } from "zod";

import { deleteApiKey } from "@/src/features/apiKey/apiKeyService";
import {
  authenticatedProcedure,
  createTRPCRouter,
} from "@/src/server/api/trpc";

/** apiKeyRouter serves the operations shared by every API key kind */
export const apiKeyRouter = createTRPCRouter({
  delete: authenticatedProcedure
    .input(z.object({ id: z.string() }))
    .mutation(deleteApiKey),
});
