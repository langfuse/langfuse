import { Badge } from "@/src/components/design-system/Badge/Badge";
import { cn } from "@/src/utils/tailwind";
import { type getNotebookProperties } from "../../fns/getNotebookProperties";

const propertyBadgeColors = {
  danger: "error",
  neutral: "filled",
  info: "info",
  success: "success",
  warning: "warning",
} as const;

export function NotebookProperties({
  entries,
  placement,
}: {
  entries: ReturnType<typeof getNotebookProperties>;
  placement: "inbox" | "header";
}) {
  return (
    <dl
      className={
        placement === "inbox"
          ? "text-muted-foreground flex min-h-5 items-center gap-2 overflow-hidden text-xs"
          : "flex flex-wrap gap-x-4 gap-y-1 text-sm"
      }
    >
      {entries.map(({ key, label, text, tone, inboxAlign }) => (
        <div
          key={key}
          className={cn(
            "flex min-w-0 items-baseline gap-1",
            placement === "inbox" && inboxAlign === "end" && "ml-auto shrink-0",
          )}
        >
          <dt className="text-muted-foreground shrink-0">{label}:</dt>
          <dd className="min-w-0 wrap-break-word">
            {tone ? (
              <Badge
                size="sm"
                text={text ?? ""}
                color={propertyBadgeColors[tone]}
              />
            ) : (
              <span
                className={
                  placement === "inbox"
                    ? "block truncate"
                    : "bg-muted rounded px-1.5"
                }
                title={text}
              >
                {text}
              </span>
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}
