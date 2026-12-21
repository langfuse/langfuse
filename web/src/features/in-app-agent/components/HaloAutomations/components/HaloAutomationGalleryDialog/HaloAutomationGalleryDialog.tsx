import {
  Activity,
  BarChart3,
  Bug,
  Clock,
  Gauge,
  Plus,
  TrendingDown,
  type IconComponent,
} from "@langfuse/icons";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { describeSchedule } from "../../fns/describeSchedule";
import { getHaloAutomationTemplates } from "../../fns/getHaloAutomationTemplates";

const templateIcons: Record<string, IconComponent> = {
  "daily-error-digest": Bug,
  "weekly-cost-latency-report": BarChart3,
  "daily-score-regression-check": TrendingDown,
  "weekly-prompt-performance": Gauge,
  "incident-watch": Activity,
};

type HaloAutomationGalleryDialogProps = {
  onCreateFromScratch: () => void;
  onSelectTemplate: (templateId: string) => void;
};

export function HaloAutomationGalleryDialog({
  onCreateFromScratch,
  onSelectTemplate,
}: HaloAutomationGalleryDialogProps) {
  const templates = getHaloAutomationTemplates();

  return (
    <Dialog
      size="lg"
      title="Create Halo automation"
      description="Pick a template or start from scratch."
      closeOnInteractionOutside
      hideCloseButton
      actions={[]}
    >
      <Dialog.Body>
        <div className="space-y-6">
          <section className="flex flex-col gap-3">
            <h4 className="text-foreground text-base font-bold">
              Start from scratch
            </h4>
            <button
              type="button"
              onClick={onCreateFromScratch}
              className="bg-popover hover:border-foreground/30 hover:bg-accent/40 flex w-full cursor-pointer items-center gap-3 rounded-lg border p-3.5 text-left transition-colors"
            >
              <div className="bg-muted flex size-9 shrink-0 items-center justify-center rounded-md border">
                <Plus size="base" color="default" aria-hidden />
              </div>
              <span className="flex min-w-0 flex-col">
                <span className="text-sm font-bold">Blank automation</span>
                <span className="text-muted-foreground text-xs">
                  Write your own instruction and configure a custom schedule.
                </span>
              </span>
            </button>
          </section>

          <section className="flex flex-col gap-3">
            <h4 className="text-foreground text-base font-bold">
              Starter templates
            </h4>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {templates.map((template) => {
                const Icon = templateIcons[template.id] ?? Clock;
                const primaryTrigger = template.triggers[0] ?? "";
                const scheduleLabel =
                  describeSchedule(primaryTrigger) ?? primaryTrigger;

                return (
                  <button
                    key={template.id}
                    type="button"
                    onClick={() => {
                      onSelectTemplate(template.id);
                    }}
                    className="bg-popover hover:border-foreground/30 hover:bg-accent/40 flex h-full w-full cursor-pointer flex-col justify-between gap-3 rounded-lg border p-3.5 text-left transition-colors"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="bg-muted flex size-8 shrink-0 items-center justify-center rounded-md border">
                        <Icon size="base" color="muted" aria-hidden />
                      </div>
                      <Badge
                        size="sm"
                        color="outline"
                        leadingIcon={Clock}
                        text={scheduleLabel}
                      />
                    </div>
                    <div className="flex flex-1 flex-col">
                      <span className="line-clamp-2 text-xs font-bold">
                        {template.name}
                      </span>
                      <p className="text-muted-foreground mt-1 line-clamp-2 text-xs">
                        {template.description}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        </div>
      </Dialog.Body>
    </Dialog>
  );
}
