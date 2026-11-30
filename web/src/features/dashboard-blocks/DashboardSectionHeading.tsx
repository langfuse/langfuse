import { useRouter } from "next/router";
import {
  DataCardActionBar,
  type DataCardActions,
} from "@/src/components/design-system/DataCardActionBar/DataCardActionBar";

export type SectionStyle = "plain" | "rule" | "label" | "band";

/** Prototype switch: `?sections=plain|rule|label|band` picks the section look. */
export function useSectionStyle(): SectionStyle {
  const value = useRouter().query.sections;
  return value === "plain" ||
    value === "rule" ||
    value === "label" ||
    value === "band"
    ? value
    : "plain";
}

/** Heading row that names the group of widgets below it. */
export function DashboardSectionHeading({
  title,
  actions,
}: {
  title: string;
  actions?: DataCardActions;
}) {
  const style = useSectionStyle();
  const bar = actions && <DataCardActionBar inline actions={actions} />;
  if (style === "band")
    return (
      <section
        className="ph-no-capture group flex h-full items-center justify-between gap-3 px-3"
        aria-label={title}
      >
        <h2 className="min-w-0 text-base font-bold">{title}</h2>
        {bar}
      </section>
    );
  if (style === "label")
    return (
      <section
        className="ph-no-capture group flex h-full flex-col justify-end px-1"
        aria-label={title}
      >
        <div className="flex items-center justify-between gap-3 border-t pt-2">
          <h2 className="text-muted-foreground min-w-0 text-sm font-medium">
            {title}
          </h2>
          {bar}
        </div>
      </section>
    );
  return (
    <section
      className="ph-no-capture group flex h-full flex-col justify-end px-1"
      aria-label={title}
    >
      <div className="flex items-center gap-3">
        <h2 className="min-w-0 shrink-0 text-lg font-bold">{title}</h2>
        <span
          aria-hidden
          className={
            style === "rule" ? "bg-border h-px min-w-0 flex-1" : "flex-1"
          }
        />
        {bar}
      </div>
    </section>
  );
}
