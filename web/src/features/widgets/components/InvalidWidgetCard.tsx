import { WidgetChartCard } from "./WidgetChartCard";
import { TrashIcon } from "@langfuse/icons";

export const UNAVAILABLE_WIDGET_TITLE = "Widget unavailable";

export const INVALID_WIDGET_MESSAGE =
  "This widget's saved configuration is invalid or unsupported.";

export function InvalidWidgetCard({
  name,
  onRemove,
}: {
  name: string;
  onRemove?: () => void;
}) {
  return (
    <WidgetChartCard
      title={name}
      content={{
        type: "error",
        title: UNAVAILABLE_WIDGET_TITLE,
        message: INVALID_WIDGET_MESSAGE,
      }}
      actions={
        onRemove
          ? {
              menu: [
                {
                  id: "remove",
                  type: "item",
                  title: "Remove widget",
                  icon: TrashIcon,
                  variant: "destructive",
                  onClick: onRemove,
                },
              ],
            }
          : undefined
      }
    />
  );
}
