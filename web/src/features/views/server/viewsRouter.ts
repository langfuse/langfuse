import { z } from "zod";
import type { Prisma } from "@langfuse/shared/src/db";
import { InvalidRequestError, LangfuseNotFoundError } from "@langfuse/shared";
import {
  createTRPCRouter,
  protectedProjectProcedure,
} from "@/src/server/api/trpc";
import { throwIfNoProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { parseViewDefinition } from "@/src/features/views/definition/schema";
import {
  VIEW_TEMPLATE_IDS,
  viewTemplate,
} from "@/src/features/views/definition/templates";

const nameSchema = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .refine((value) => !value.includes("<"), "Name cannot contain HTML");

const descriptionSchema = z.string().trim().max(500).nullish();

const projectInput = z.object({ projectId: z.string() });

/** The only gate a definition passes before it is stored. */
function readDefinition(definition: unknown) {
  const parsed = parseViewDefinition(definition);
  if (!parsed.ok) throw new InvalidRequestError(parsed.error);
  return parsed.definition as unknown as Prisma.InputJsonValue;
}

const viewSelect = {
  id: true,
  name: true,
  description: true,
  definition: true,
  isHome: true,
  updatedAt: true,
} as const;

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
        select: {
          id: true,
          name: true,
          description: true,
          isHome: true,
          createdAt: true,
          updatedAt: true,
        },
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
        select: viewSelect,
      });
      if (!view) throw new LangfuseNotFoundError("View not found");
      return view;
    }),

  home: protectedProjectProcedure
    .input(projectInput)
    .query(async ({ ctx, input }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: input.projectId,
        scope: "dashboards:read",
      });
      return ctx.prisma.savedView.findFirst({
        where: { projectId: input.projectId, isHome: true },
        select: viewSelect,
      });
    }),

  create: protectedProjectProcedure
    .input(
      projectInput.extend({
        name: nameSchema,
        description: descriptionSchema,
        template: z.enum(VIEW_TEMPLATE_IDS),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: input.projectId,
        scope: "dashboards:CUD",
      });
      return ctx.prisma.savedView.create({
        data: {
          projectId: input.projectId,
          name: input.name,
          description: input.description ?? null,
          definition: readDefinition(viewTemplate(input.template)),
        },
        select: { id: true, name: true },
      });
    }),

  update: protectedProjectProcedure
    .input(
      projectInput.extend({
        viewId: z.string(),
        name: nameSchema.optional(),
        description: descriptionSchema,
        definition: z.unknown(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: input.projectId,
        scope: "dashboards:CUD",
      });
      const updated = await ctx.prisma.savedView.updateMany({
        where: { id: input.viewId, projectId: input.projectId },
        data: {
          name: input.name,
          description: input.description,
          definition: readDefinition(input.definition),
        },
      });
      if (updated.count === 0)
        throw new LangfuseNotFoundError("View not found");
      return { id: input.viewId };
    }),

  setHome: protectedProjectProcedure
    .input(projectInput.extend({ viewId: z.string().nullable() }))
    .mutation(async ({ ctx, input }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: input.projectId,
        scope: "dashboards:CUD",
      });
      const { viewId } = input;
      return ctx.prisma.$transaction(async (tx) => {
        await tx.savedView.updateMany({
          where: { projectId: input.projectId, isHome: true },
          data: { isHome: false },
        });
        if (viewId === null) return { viewId: null };
        const updated = await tx.savedView.updateMany({
          where: { id: viewId, projectId: input.projectId },
          data: { isHome: true },
        });
        if (updated.count === 0)
          throw new LangfuseNotFoundError("View not found");
        return { viewId };
      });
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
