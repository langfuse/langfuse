import { z } from "zod/v4";
import {
  createTRPCRouter,
  protectedProjectProcedureWithoutTracing,
} from "@/src/server/api/trpc";
import {
  appSourceSchema,
  appPlacementSchema,
  appMountInputSchema,
} from "../contracts";
import {
  addAppVersion,
  assertAppsAccess,
  createApp,
  isAppsAvailable,
  listApps,
  mountApp,
  saveAppPlacement,
} from "./service";

const projectId = z.string().min(1).max(200);
const appId = z.string().min(1).max(200);
const procedure = protectedProjectProcedureWithoutTracing;

export const appsRouter = createTRPCRouter({
  enabled: procedure.input(z.object({ projectId })).query(({ ctx, input }) => {
    if (!isAppsAvailable(ctx.session)) return false;
    assertAppsAccess(ctx.session, input.projectId);
    return true;
  }),
  list: procedure
    .input(z.object({ projectId }))
    .query(({ ctx, input }) => listApps(ctx.session, input.projectId)),
  create: procedure
    .input(
      z
        .object({
          projectId,
          name: z.string().trim().min(1).max(100),
          source: appSourceSchema,
        })
        .strict(),
    )
    .mutation(({ ctx, input }) => createApp(ctx.session, input)),
  addVersion: procedure
    .input(z.object({ projectId, appId, source: appSourceSchema }).strict())
    .mutation(({ ctx, input }) => addAppVersion(ctx.session, input)),
  updatePlacement: procedure
    .input(
      z
        .object({
          projectId,
          appId,
          placementId: z.string().min(1).max(200).optional(),
          expectedRevision: z.number().int().positive().optional(),
          version: z.number().int().positive(),
          enabled: z.boolean(),
          placement: appPlacementSchema,
        })
        .strict(),
    )
    .mutation(({ ctx, input }) => saveAppPlacement(ctx.session, input)),
  mount: procedure
    .input(appMountInputSchema)
    .query(({ ctx, input }) => mountApp(ctx.session, input)),
});
