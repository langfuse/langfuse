import { useId, useRef, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { type z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
import { dashboardMarkdownConfigSchema } from "@langfuse/shared/dashboards";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import { Form } from "@/src/components/design-system/Form/Form";
import { Textarea } from "@/src/components/ui/textarea";
import { DashboardMarkdown } from "./DashboardMarkdown";
import { markdownEditorValues } from "./markdownEditorValues";

const markdownFormSchema = dashboardMarkdownConfigSchema.refine(
  (config) => config.content.trim().length > 0,
  { path: ["content"], message: "Add Markdown content." },
);
type MarkdownConfig = z.infer<typeof dashboardMarkdownConfigSchema>;

export function DashboardMarkdownEditor({
  initial,
  pending,
  error,
  onSave,
  onCancel,
  onPreview,
}: {
  initial: MarkdownConfig;
  pending: boolean;
  error: string | undefined;
  onSave: (config: MarkdownConfig) => void;
  onCancel: () => void;
  onPreview: () => void;
}) {
  const form = useForm<
    z.input<typeof markdownFormSchema>,
    undefined,
    MarkdownConfig
  >({
    resolver: zodResolver(markdownFormSchema),
    defaultValues: markdownEditorValues(initial),
    mode: "onChange",
  });
  const content = useWatch({
    control: form.control,
    name: "content",
  });
  const [tab, setTab] = useState("write");
  // The preview takes the height the text field had, so the dialog keeps its size.
  const writeBox = useRef<HTMLDivElement>(null);
  const [writeHeight, setWriteHeight] = useState<number>();
  const formId = useId();
  return (
    <Dialog
      title="Markdown"
      size="lg"
      noCapture
      hideCloseButton
      requireExplicitClose={pending}
      actions={[
        {
          label: "Cancel",
          variant: "secondary",
          disabled: pending,
          onClick: onCancel,
        },
        {
          label: "Save",
          loading: pending,
          disabled: !form.formState.isValid || pending,
          type: "submit",
          form: formId,
        },
      ]}
    >
      <Dialog.Body separators="both">
        <Form
          id={formId}
          actions={[]}
          density="compact"
          onSubmit={form.handleSubmit(onSave)}
        >
          <Tabs
            value={tab}
            onValueChange={(next) => {
              if (next === tab) return;
              if (next === "preview") {
                setWriteHeight(writeBox.current?.offsetHeight);
                onPreview();
              }
              setTab(next);
            }}
          >
            <Tabs.List variant="underline">
              <Tabs.Trigger value="write" label="Content" />
              <Tabs.Trigger value="preview" label="Preview" />
            </Tabs.List>
            <Tabs.Content value="write">
              <div className="flex flex-col gap-2 pt-3">
                <div ref={writeBox} className="flex flex-col">
                  <Textarea
                    {...form.register("content")}
                    aria-label="Markdown content"
                    aria-describedby={
                      form.formState.errors.content
                        ? `${formId}-error`
                        : undefined
                    }
                    aria-invalid={Boolean(form.formState.errors.content)}
                    disabled={pending}
                    maxLength={100_000}
                    rows={14}
                    placeholder={
                      "## What changed\nAdd context, links, or a decision for your team."
                    }
                  />
                </div>
                {form.formState.errors.content && (
                  <p
                    id={`${formId}-error`}
                    role="alert"
                    className="text-destructive text-sm"
                  >
                    {form.formState.errors.content.message}
                  </p>
                )}
              </div>
            </Tabs.Content>
            <Tabs.Content value="preview">
              <div className="pt-3">
                <div style={{ height: writeHeight }}>
                  <DashboardMarkdown title="" content={content} fillContainer />
                </div>
              </div>
            </Tabs.Content>
          </Tabs>
        </Form>
        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
      </Dialog.Body>
    </Dialog>
  );
}
