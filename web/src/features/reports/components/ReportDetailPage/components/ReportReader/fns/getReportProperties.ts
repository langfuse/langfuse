import { type RouterOutputs } from "@/src/utils/api";

type Report = RouterOutputs["reports"]["view"];
type InboxLayout = Extract<Report["layout"], { kind: "inbox" }>;

export function getReportProperties(
  properties: Report["documents"][number]["properties"] | undefined,
  fields: InboxLayout["propertyDisplay"],
) {
  if (
    !properties ||
    typeof properties !== "object" ||
    Array.isArray(properties)
  )
    return [];
  return (
    fields ?? Object.keys(properties).map((key) => ({ key, label: key }))
  ).flatMap(
    ({
      key,
      label,
      options,
      inboxAlign,
    }: NonNullable<InboxLayout["propertyDisplay"]>[number]) => {
      if (!Object.prototype.propertyIsEnumerable.call(properties, key))
        return [];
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
    },
  );
}
