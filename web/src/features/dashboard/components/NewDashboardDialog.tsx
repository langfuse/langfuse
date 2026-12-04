import { Plus } from "@langfuse/icons";
import { type ComponentProps } from "react";
import { Button } from "@/src/components/design-system/Button/Button";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { ListCard } from "@/src/features/dashboard-blocks/ListCard";
import { WidgetTypeIllustration } from "@/src/features/dashboard-blocks/WidgetTypeIllustration";
import { InAppAgentDashboardComposer } from "@/src/features/in-app-agent/components/InAppAgentDashboardComposer";

// Every template card shows the same sketch.
const THUMBNAIL_CHART_TYPES = [
  "NUMBER",
  "PIVOT_TABLE",
  "LINE_TIME_SERIES",
  "HORIZONTAL_BAR",
];

const headingClassName = "text-muted-foreground mb-2 text-xs font-bold";

export function NewDashboardDialog({
  halo,
  templates,
  disabled,
  onHaloSubmitted,
  onSelectTemplate,
  onCreateBlank,
  onCancel,
}: {
  /** Shows the Halo prompt field; left out when the assistant is unavailable. */
  halo?: Pick<
    ComponentProps<typeof InAppAgentDashboardComposer>,
    "openAssistant" | "submit"
  >;
  templates: { id: string; name: string }[];
  /** True while a dashboard is being created. */
  disabled: boolean;
  onHaloSubmitted: () => void;
  onSelectTemplate: (id: string) => void;
  onCreateBlank: () => void;
  onCancel: () => void;
}) {
  return (
    <Dialog title="New dashboard" size="md" noCapture>
      <Dialog.Body separators="both">
        <div className="flex flex-col gap-6">
          {halo && (
            <InAppAgentDashboardComposer
              {...halo}
              disabled={disabled}
              onSubmitted={onHaloSubmitted}
            />
          )}
          {templates.length > 0 && (
            <section>
              <h3 className={headingClassName}>Start from a template</h3>
              <div className="grid gap-2 sm:grid-cols-2">
                {templates.map((template) => (
                  <button
                    key={template.id}
                    type="button"
                    disabled={disabled}
                    onClick={() => onSelectTemplate(template.id)}
                    className="group hover:bg-accent focus-visible:border-foreground/40 focus-visible:ring-foreground/10 flex min-w-0 items-center gap-3 rounded-lg border p-2 text-left transition-colors focus-visible:ring-3 focus-visible:outline-hidden disabled:pointer-events-none disabled:opacity-50"
                  >
                    <span className="bg-muted group-hover:bg-background flex h-14 w-20 shrink-0 items-center justify-center rounded-md transition-colors">
                      <span className="grid grid-cols-2 gap-1">
                        {THUMBNAIL_CHART_TYPES.map((type) => (
                          <WidgetTypeIllustration
                            key={type}
                            type={type}
                            size="sm"
                          />
                        ))}
                      </span>
                    </span>
                    <span className="min-w-0 truncate" title={template.name}>
                      {template.name}
                    </span>
                  </button>
                ))}
              </div>
            </section>
          )}
          <section>
            <h3 className={headingClassName}>Start from scratch</h3>
            <div className="flex">
              <ListCard
                icon={Plus}
                title="Blank dashboard"
                disabled={disabled}
                onClick={onCreateBlank}
              />
            </div>
          </section>
        </div>
      </Dialog.Body>
      <div className="flex shrink-0 justify-end p-4">
        <Button variant="outline" text="Cancel" onClick={onCancel} />
      </div>
    </Dialog>
  );
}
