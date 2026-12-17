import { z } from "zod";

export const IN_APP_AGENT_CREATE_NOTIFICATION_TOOL_NAME =
  "create_notification" as const;

export const HALO_AUTOMATION_NOTIFICATION_MAX_TITLE_LENGTH = 150;
export const HALO_AUTOMATION_NOTIFICATION_MAX_TEXT_LENGTH = 12_000;
export const HALO_AUTOMATION_NOTIFICATION_MAX_LINK_LENGTH = 2_048;
export const HALO_AUTOMATION_NOTIFICATION_MAX_REPORT_BLOCKS = 5;

export const HaloAutomationNotificationDestinationTypeSchema = z.enum([
  "SLACK",
]);
export type HaloAutomationNotificationDestinationType = z.infer<
  typeof HaloAutomationNotificationDestinationTypeSchema
>;

export const HaloAutomationSlackDestinationConfigSchema = z.strictObject({
  channelId: z.string().trim().min(1),
  channelName: z.string().trim().min(1),
  isPrivate: z.boolean(),
});
export type HaloAutomationSlackDestinationConfig = z.infer<
  typeof HaloAutomationSlackDestinationConfigSchema
>;

export const HaloAutomationNotificationDestinationInputSchema =
  z.discriminatedUnion("type", [
    z.strictObject({
      type: z.literal("SLACK"),
      enabled: z.boolean(),
      channelId: z.string().trim().min(1),
      channelName: z.string().trim().min(1),
    }),
  ]);
export type HaloAutomationNotificationDestinationInput = z.infer<
  typeof HaloAutomationNotificationDestinationInputSchema
>;

export const HaloAutomationNotificationReportBlockRefSchema = z.strictObject({
  reportId: z.string().trim().min(1),
  documentId: z.string().trim().min(1).optional(),
  blockId: z.string().trim().min(1),
  revision: z.number().int().min(1).optional(),
  caption: z.string().trim().min(1).max(200).optional(),
});
export type HaloAutomationNotificationReportBlockRef = z.infer<
  typeof HaloAutomationNotificationReportBlockRefSchema
>;

export function isSafeNotificationLink(value: string): boolean {
  if (value.startsWith("/")) {
    return !value.startsWith("//");
  }
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

export const HaloAutomationCreateNotificationArgsSchema = z.strictObject({
  title: z
    .string()
    .trim()
    .min(1)
    .max(HALO_AUTOMATION_NOTIFICATION_MAX_TITLE_LENGTH),
  text: z
    .string()
    .trim()
    .min(1)
    .max(HALO_AUTOMATION_NOTIFICATION_MAX_TEXT_LENGTH),
  link: z
    .string()
    .trim()
    .min(1)
    .max(HALO_AUTOMATION_NOTIFICATION_MAX_LINK_LENGTH)
    .refine(
      isSafeNotificationLink,
      "Link must be an http(s) URL or an app-relative path starting with '/'.",
    )
    .optional(),
  reportBlocks: z
    .array(HaloAutomationNotificationReportBlockRefSchema)
    .max(HALO_AUTOMATION_NOTIFICATION_MAX_REPORT_BLOCKS)
    .optional(),
});
export type HaloAutomationCreateNotificationArgs = z.infer<
  typeof HaloAutomationCreateNotificationArgsSchema
>;

export const HaloAutomationNotificationDeliveryStatusSchema = z.enum([
  "PENDING",
  "DELIVERED",
  "FAILED",
]);
export type HaloAutomationNotificationDeliveryStatus = z.infer<
  typeof HaloAutomationNotificationDeliveryStatusSchema
>;

export const HaloAutomationNotificationDestinationResultSchema = z.strictObject(
  {
    destinationId: z.string().min(1),
    type: HaloAutomationNotificationDestinationTypeSchema,
    status: z.enum(["PENDING", "DELIVERED", "FAILED"]),
    channelId: z.string().optional(),
    messageTs: z.string().optional(),
    uploadedBlockIds: z.array(z.string()).optional(),
    imageFallback: z.boolean().optional(),
    error: z.string().optional(),
    deliveredAt: z.string().optional(),
  },
);
export type HaloAutomationNotificationDestinationResult = z.infer<
  typeof HaloAutomationNotificationDestinationResultSchema
>;
