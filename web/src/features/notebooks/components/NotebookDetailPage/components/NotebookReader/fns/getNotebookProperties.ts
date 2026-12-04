import { type RouterOutputs } from "@/src/utils/api";

type Notebook = RouterOutputs["notebooks"]["view"];
type InboxLayout = Extract<Notebook["layout"], { kind: "inbox" }>;

export function getNotebookProperties(
  properties: Notebook["documents"][number]["properties"] | undefined,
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
