import { type z } from "zod";
import { type InboxPropertyDisplaySchema } from "../schema";

type InboxPropertyDisplay = z.output<typeof InboxPropertyDisplaySchema>;

function isPropertyRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function getReportProperties(
  properties: unknown,
  fields: InboxPropertyDisplay[] | undefined,
) {
  if (!isPropertyRecord(properties)) return [];
  return (
    fields ?? Object.keys(properties).map((key) => ({ key, label: key }))
  ).flatMap(({ key, label, options, inboxAlign }: InboxPropertyDisplay) => {
    if (!Object.prototype.propertyIsEnumerable.call(properties, key)) return [];
    const value = properties[key];
    const tone = options?.find((option) => option.value === value)?.tone;
    return [
      {
        key,
        label,
        text: typeof value === "string" ? value : JSON.stringify(value),
        tone,
        inboxAlign,
      },
    ];
  });
}
