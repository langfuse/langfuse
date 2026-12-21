import { ArrowRight, Clock, Plus } from "@langfuse/icons";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { describeSchedule } from "../../fns/describeSchedule";
import {
  getHaloAutomationTemplates,
  type HaloAutomationTemplate,
} from "../../fns/getHaloAutomationTemplates";

type HaloAutomationTemplateDialogProps = {
  onSelectTemplate: (template: HaloAutomationTemplate) => void;
  onCreateFromScratch: () => void;
};

export function HaloAutomationTemplateDialog({
  onSelectTemplate,
  onCreateFromScratch,
}: HaloAutomationTemplateDialogProps) {
  const templates = getHaloAutomationTemplates();

  return (
    <Dialog
      title="Create Halo automation"
      description="Start from a template or configure a custom automation from scratch."
      size="md"
      closeLabel="Cancel"
    >
      <Dialog.Body>
        <div className="flex flex-col gap-5">
          <button
            type="button"
            onClick={onCreateFromScratch}
            className="hover:bg-accent/50 focus-visible:ring-ring flex w-full cursor-pointer items-center justify-between gap-3 rounded-lg border p-3.5 text-left transition-colors focus-visible:ring-2 focus-visible:outline-hidden"
          >
            <div className="flex min-w-0 items-center gap-3">
              <div className="bg-muted flex size-9 shrink-0 items-center justify-center rounded-md border">
                <Plus size="base" color="muted" aria-hidden />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-bold">Start from scratch</div>
                <p className="text-muted-foreground text-sm">
                  Write your own Halo instruction and custom schedule.
                </p>
              </div>
            </div>
            <ArrowRight size="base" color="muted" aria-hidden />
          </button>

          <div className="flex flex-col gap-2">
            <h3 className="text-muted-foreground text-xs font-bold tracking-wide uppercase">
              Templates
            </h3>
            <div className="flex flex-col gap-2">
              {templates.map((template) => {
                const primaryTrigger = template.triggers[0] ?? "";
                const scheduleLabel =
                  describeSchedule(primaryTrigger) ?? primaryTrigger;
                return (
                  <button
                    key={template.id}
                    type="button"
                    onClick={() => {
                      onSelectTemplate(template);
                    }}
                    className="hover:bg-accent/50 focus-visible:ring-ring flex w-full cursor-pointer items-start justify-between gap-3 rounded-lg border p-3.5 text-left transition-colors focus-visible:ring-2 focus-visible:outline-hidden"
                  >
                    <div className="flex min-w-0 flex-col gap-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold">
                          {template.name}
                        </span>
                        <Badge
                          size="sm"
                          color="outline"
                          leadingIcon={Clock}
                          text={scheduleLabel}
                        />
                      </div>
                      <p className="text-muted-foreground text-sm">
                        {template.description}
                      </p>
                    </div>
                    <span className="mt-0.5 shrink-0">
                      <ArrowRight size="base" color="muted" aria-hidden />
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </Dialog.Body>
    </Dialog>
  );
}
