import { Plus } from "@langfuse/icons";
import { type ComponentProps } from "react";
import { Button } from "@/src/components/design-system/Button/Button";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { FormError } from "@/src/components/design-system/FormError/FormError";
import { ListCard } from "@/src/features/dashboard-blocks/ListCard";
import { InAppAgentAiFeaturesOffComposer } from "@/src/features/in-app-agent/components/InAppAgentAiFeaturesOffComposer";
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
  pending = false,
  halo,
  templates,
  disabled,
  error,
  onHaloSubmitted,
  onSelectTemplate,
  onCreateBlank,
  onCancel,
}: {
  /** Body waits; the prompt must not render before org AI Features is known. */
  pending?: boolean;
  /** Shows the Halo prompt field, disabled with AI features off; left out when the assistant is unavailable. */
  halo?:
    | ({ status: "ready" } & Pick<
        ComponentProps<typeof InAppAgentDashboardComposer>,
        "openAssistant" | "submit"
      >)
    | ({ status: "aiFeaturesOff" } & Pick<
        ComponentProps<typeof InAppAgentAiFeaturesOffComposer>,
        "organizationId"
      >);
  templates: { id: string; name: string }[];
  /** True while a dashboard is being created. */
  disabled: boolean;
  /** Inline error shown when creating a dashboard fails. */
  error?: string | null;
  onHaloSubmitted: () => void;
  onSelectTemplate: (id: string) => void;
  onCreateBlank: () => void;
  onCancel: () => void;
}) {
  return (
    <Dialog title="New dashboard" size="md" noCapture>
      <Dialog.Body separators="both">
        {pending ? (
          <p className="text-muted-foreground py-8" role="status">
            Loading dashboard options…
          </p>
        ) : (
          <div className="flex flex-col gap-6">
            {halo?.status === "ready" && (
              <InAppAgentDashboardComposer
                openAssistant={halo.openAssistant}
                submit={halo.submit}
                disabled={disabled}
                onSubmitted={onHaloSubmitted}
              />
            )}
            {halo?.status === "aiFeaturesOff" && (
              <InAppAgentAiFeaturesOffComposer
                label="Describe the dashboard you want"
                submitLabel="Create with Langfuse Halo"
                organizationId={halo.organizationId}
                entryPoint="new_dashboard"
              />
            )}
            {templates.length > 0 && (
              <section>
                <h3 className={headingClassName}>Start from a template</h3>
                <div className="grid gap-2 sm:grid-cols-2">
                  {templates.map((template) => (
                    <ListCard
                      key={template.id}
                      thumbnail={THUMBNAIL_CHART_TYPES}
                      title={template.name}
                      disabled={disabled}
                      onClick={() => onSelectTemplate(template.id)}
                    />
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
            <FormError announce message={error} />
          </div>
        )}
      </Dialog.Body>
      <div className="flex shrink-0 justify-end p-4">
        <Button variant="outline" text="Cancel" onClick={onCancel} />
      </div>
    </Dialog>
  );
}
