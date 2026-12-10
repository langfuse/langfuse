import { z } from "zod/v4";

export const APP_PROTOCOL = "langfuse-app/v1" as const;
export const APP_HTML_MAX_BYTES = 1_000_000;
const id = z.string().min(1).max(200);
export const appSourceSchema = z.discriminatedUnion("mode", [
  z
    .object({
      mode: z.literal("hosted"),
      html: z.string().min(1).max(APP_HTML_MAX_BYTES),
    })
    .strict(),
  z.object({ mode: z.literal("external"), url: z.url().max(2048) }).strict(),
]);
const layout = {
  heightPx: z.number().int().min(120).max(1200).default(400),
  scrollbars: z.boolean().default(true),
};
export const appPlacementSchema = z.discriminatedUnion("surface", [
  z
    .object({ surface: z.literal("app"), config: z.object({}).strict() })
    .strict(),
  z
    .object({
      surface: z.literal("annotation_queue"),
      config: z.object({ queueId: id, ...layout }).strict(),
    })
    .strict(),
  z
    .object({
      surface: z.literal("dashboard_widget"),
      config: z.object({ dashboardId: id, ...layout }).strict(),
    })
    .strict(),
  z
    .object({
      surface: z.literal("tool_call"),
      config: z
        .object({ toolName: z.string().min(1).max(200), ...layout })
        .strict(),
    })
    .strict(),
]);
const appResourceSchema = z
  .object({
    type: z.enum(["trace", "observation", "session"]),
    id,
    traceId: id.optional(),
  })
  .strict();
export const appMountInputSchema = z
  .object({
    projectId: id,
    placementId: id,
    resource: appResourceSchema.optional(),
  })
  .strict();
const appContextSchema = z.object({
  projectId: id,
  app: z.object({ id, version: z.number().int().positive() }),
  placement: z.object({
    id,
    target: z.union([
      z.object({ queueId: id }).strict(),
      z.object({ dashboardId: id }).strict(),
      z.object({ toolName: id }).strict(),
      z.object({}).strict(),
    ]),
    surface: z.enum([
      "app",
      "annotation_queue",
      "dashboard_widget",
      "tool_call",
    ]),
  }),
  viewer: z.object({ id, name: z.string().nullable() }),
  resource: appResourceSchema.optional(),
  location: z.object({ search: z.string().max(4096) }).optional(),
});
export type AppSource = z.infer<typeof appSourceSchema>;
export type AppPlacement = z.infer<typeof appPlacementSchema>;
export type AppResource = z.infer<typeof appResourceSchema>;
type AppContext = z.infer<typeof appContextSchema>;
export type AppMount = {
  projectId: string;
  app: { id: string; name: string };
  placement: AppPlacement & { id: string; version: number; revision: number };
  source: AppSource;
  context: AppContext;
};
export const appCallInputSchema = z
  .object({
    projectId: id,
    placementId: id,
    version: z.number().int().positive(),
    placementRevision: z.number().int().positive(),
    resource: appResourceSchema.optional(),
    method: z.literal("project.get"),
    params: z.object({}).strict(),
  })
  .strict();
export type AppCallInput = z.infer<typeof appCallInputSchema>;
