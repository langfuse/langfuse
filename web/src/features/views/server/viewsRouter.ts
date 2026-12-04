import { z } from "zod";
import type { Prisma } from "@langfuse/shared/src/db";
import { InvalidRequestError, LangfuseNotFoundError } from "@langfuse/shared";
import {
  createTRPCRouter,
  protectedProjectProcedure,
} from "@/src/server/api/trpc";
import { throwIfNoProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { parsePatch } from "@/src/features/views/patch/schema";

const nameSchema = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .refine((value) => !value.includes("<"), "Name cannot contain HTML");

const projectInput = z.object({ projectId: z.string() });

function readPatch(patch: unknown) {
  const parsed = parsePatch(patch);
  if (!parsed.ok) throw new InvalidRequestError(parsed.error);
  return parsed.patch;
}

export const viewsRouter = createTRPCRouter({
  all: protectedProjectProcedure
    .input(projectInput)
    .query(async ({ ctx, input }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: input.projectId,
        scope: "dashboards:read",
      });
      return ctx.prisma.savedView.findMany({
        where: { projectId: input.projectId },
        orderBy: { updatedAt: "desc" },
        take: 100,
        select: { id: true, name: true, updatedAt: true },
      });
    }),

  byId: protectedProjectProcedure
    .input(projectInput.extend({ viewId: z.string() }))
    .query(async ({ ctx, input }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: input.projectId,
        scope: "dashboards:read",
      });
      const view = await ctx.prisma.savedView.findFirst({
        where: { id: input.viewId, projectId: input.projectId },
        select: { id: true, name: true, patch: true, updatedAt: true },
      });
      if (!view) throw new LangfuseNotFoundError("View not found");
      return view;
    }),

  create: protectedProjectProcedure
    .input(projectInput.extend({ name: nameSchema, patch: z.unknown() }))
    .mutation(async ({ ctx, input }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: input.projectId,
        scope: "dashboards:CUD",
      });
      const patch = readPatch(input.patch);
      return ctx.prisma.savedView.create({
        data: {
          projectId: input.projectId,
          name: input.name,
          patch: patch as Prisma.InputJsonValue,
        },
        select: { id: true, name: true },
      });
    }),

  update: protectedProjectProcedure
    .input(
      projectInput.extend({
        viewId: z.string(),
        name: nameSchema,
        patch: z.unknown(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: input.projectId,
        scope: "dashboards:CUD",
      });
      const patch = readPatch(input.patch);
      const updated = await ctx.prisma.savedView.updateMany({
        where: { id: input.viewId, projectId: input.projectId },
        data: {
          name: input.name,
          patch: patch as Prisma.InputJsonValue,
        },
      });
      if (updated.count === 0)
        throw new LangfuseNotFoundError("View not found");
      return { id: input.viewId, name: input.name };
    }),

  delete: protectedProjectProcedure
    .input(projectInput.extend({ viewId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: input.projectId,
        scope: "dashboards:CUD",
      });
      const deleted = await ctx.prisma.savedView.deleteMany({
        where: { id: input.viewId, projectId: input.projectId },
      });
      if (deleted.count === 0)
        throw new LangfuseNotFoundError("View not found");
      return { ok: true as const };
    }),
});
