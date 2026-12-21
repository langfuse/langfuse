import { useId } from "react";
import {
  Activity,
  BarChart3,
  Bug,
  Clock,
  Gauge,
  TrendingDown,
  type IconComponent,
} from "@langfuse/icons";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Button } from "@/src/components/design-system/Button/Button";
import { describeSchedule } from "../../fns/describeSchedule";
import { getHaloAutomationTemplates } from "../../fns/getHaloAutomationTemplates";

const templateIcons: Record<string, IconComponent> = {
  "daily-error-digest": Bug,
  "weekly-cost-latency-report": BarChart3,
  "daily-score-regression-check": TrendingDown,
  "weekly-prompt-performance": Gauge,
  "hourly-incident-watch": Activity,
};

type HaloAutomationTemplateGridProps = {
  getTemplateHref: (templateId: string) => string;
};

export function HaloAutomationTemplateGrid({
  getTemplateHref,
}: HaloAutomationTemplateGridProps) {
  const headingId = useId();
  const templates = getHaloAutomationTemplates();

  return (
    <section aria-labelledby={headingId} className="space-y-3">
      <h2 id={headingId} className="text-muted-foreground text-sm font-bold">
        Templates
      </h2>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
        {templates.map((template) => {
          const Icon = templateIcons[template.id] ?? Clock;
          const primaryTrigger = template.triggers[0] ?? "";
          const scheduleLabel =
            describeSchedule(primaryTrigger) ?? primaryTrigger;

          return (
            <div
              key={template.id}
              className="bg-card flex flex-col justify-between gap-3 rounded-lg border p-4"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="bg-muted flex size-8 shrink-0 items-center justify-center rounded-md border">
                  <Icon size="base" color="muted" aria-hidden />
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  text="Use template"
                  href={getTemplateHref(template.id)}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm font-bold">{template.name}</h3>
                  <Badge
                    size="sm"
                    color="outline"
                    leadingIcon={Clock}
                    text={scheduleLabel}
                  />
                </div>
                <p className="text-muted-foreground line-clamp-2 text-sm">
                  {template.description}
                </p>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
