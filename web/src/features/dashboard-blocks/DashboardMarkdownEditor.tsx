import { useId, useRef } from "react";
import { useForm, useWatch } from "react-hook-form";
import { type z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
import { dashboardMarkdownConfigSchema } from "@langfuse/shared/dashboards";
import {
  Bold,
  Code,
  Heading,
  Italic,
  Link,
  List,
  ListOrdered,
  type IconComponent,
} from "@langfuse/icons";
import { Button } from "@/src/components/design-system/Button/Button";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";
import { Textarea } from "@/src/components/ui/textarea";
import { DashboardMarkdown } from "./DashboardMarkdown";
import { markdownEditorValues } from "./markdownEditorValues";
import { ChartEditorDialog } from "./multi-query/ChartEditorDialog";

const markdownFormSchema = dashboardMarkdownConfigSchema.refine(
  (config) => config.content.trim().length > 0,
  { path: ["content"], message: "Add Markdown content." },
);
type MarkdownConfig = z.infer<typeof dashboardMarkdownConfigSchema>;

type Edit = { value: string; from: number; to: number };

/** Wraps the selection, or a placeholder word when nothing is selected. */
function wrap(
  value: string,
  from: number,
  to: number,
  before: string,
  after: string,
  placeholder: string,
): Edit {
  const text = value.slice(from, to) || placeholder;
  return {
    value: value.slice(0, from) + before + text + after + value.slice(to),
    from: from + before.length,
    to: from + before.length + text.length,
  };
}

/** Puts a prefix on every line the selection touches. */
function prefixLines(
  value: string,
  from: number,
  to: number,
  prefix: (index: number) => string,
): Edit {
  const start = value.lastIndexOf("\n", from - 1) + 1;
  const nextBreak = value.indexOf("\n", to);
  const end = nextBreak === -1 ? value.length : nextBreak;
  const lines = value
    .slice(start, end)
    .split("\n")
    .map((line, index) => prefix(index) + line)
    .join("\n");
  return {
    value: value.slice(0, start) + lines + value.slice(end),
    from: start + lines.length,
    to: start + lines.length,
  };
}

const formats: {
  id: string;
  label: string;
  icon: IconComponent;
  key?: string;
  apply: (value: string, from: number, to: number) => Edit;
}[] = [
  {
    id: "heading",
    label: "Heading",
    icon: Heading,
    apply: (value, from, to) => prefixLines(value, from, to, () => "## "),
  },
  {
    id: "bold",
    label: "Bold",
    icon: Bold,
    key: "b",
    apply: (value, from, to) => wrap(value, from, to, "**", "**", "text"),
  },
  {
    id: "italic",
    label: "Italic",
    icon: Italic,
    key: "i",
    apply: (value, from, to) => wrap(value, from, to, "_", "_", "text"),
  },
  {
    id: "link",
    label: "Link",
    icon: Link,
    key: "k",
    apply: (value, from, to) => {
      const text = value.slice(from, to) || "text";
      const open = `[${text}](`;
      return {
        value: `${value.slice(0, from)}${open}https://)${value.slice(to)}`,
        from: from + open.length,
        to: from + open.length + "https://".length,
      };
    },
  },
  {
    id: "code",
    label: "Code",
    icon: Code,
    apply: (value, from, to) => wrap(value, from, to, "`", "`", "code"),
  },
  {
    id: "bullets",
    label: "Bulleted list",
    icon: List,
    apply: (value, from, to) => prefixLines(value, from, to, () => "- "),
  },
  {
    id: "numbers",
    label: "Numbered list",
    icon: ListOrdered,
    apply: (value, from, to) =>
      prefixLines(value, from, to, (index) => `${index + 1}. `),
  },
];

export function DashboardMarkdownEditor({
  initial,
  pending,
  error,
  onSave,
  onCancel,
}: {
  initial: MarkdownConfig;
  pending: boolean;
  error: string | undefined;
  onSave: (config: MarkdownConfig) => void;
  onCancel: () => void;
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
  const formId = useId();
  const textarea = useRef<HTMLTextAreaElement | null>(null);
  const { ref: registerRef, ...field } = form.register("content");
  const format = (apply: (typeof formats)[number]["apply"]) => {
    const element = textarea.current;
    if (!element) return;
    const edit = apply(
      element.value,
      element.selectionStart,
      element.selectionEnd,
    );
    form.setValue("content", edit.value, {
      shouldDirty: true,
      shouldValidate: true,
    });
    element.focus();
    element.setSelectionRange(edit.from, edit.to);
  };
  return (
    <ChartEditorDialog title="Markdown" isSaving={pending}>
      <Dialog.Body>
        <form
          id={formId}
          onSubmit={form.handleSubmit(onSave)}
          className="ph-no-capture -m-4 flex min-h-80 min-w-0 flex-1 flex-col border-t"
        >
          <div className="grid min-h-0 flex-1 grid-rows-2 md:grid-cols-2 md:grid-rows-1">
            <div className="bg-muted/50 flex min-h-0 min-w-0 flex-col gap-2 border-b p-5 md:border-r md:border-b-0">
              <div
                role="toolbar"
                aria-label="Formatting"
                className="text-muted-foreground -ml-1 flex shrink-0 items-center"
              >
                {formats.map(({ id, label, icon, apply }) => (
                  <Tooltip key={id} label={label}>
                    {({ getTriggerProps }) => (
                      <IconButton
                        label={label}
                        icon={icon}
                        size="sm"
                        disabled={pending}
                        {...getTriggerProps({ onClick: () => format(apply) })}
                      />
                    )}
                  </Tooltip>
                ))}
              </div>
              <Textarea
                {...field}
                ref={(element) => {
                  registerRef(element);
                  textarea.current = element;
                }}
                aria-label="Markdown content"
                aria-describedby={
                  form.formState.errors.content ? `${formId}-error` : undefined
                }
                aria-invalid={Boolean(form.formState.errors.content)}
                disabled={pending}
                maxLength={100_000}
                className="min-h-0 flex-1 resize-none"
                placeholder={
                  "## What changed\nAdd context, links, or a decision for your team."
                }
                onKeyDown={(event) => {
                  if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
                  const match = formats.find(
                    (item) => item.key === event.key.toLowerCase(),
                  );
                  if (!match) return;
                  event.preventDefault();
                  format(match.apply);
                }}
              />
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
            <div className="flex min-h-0 min-w-0 flex-col gap-3 p-5">
              <h3 className="shrink-0 text-sm font-bold">Preview</h3>
              <div className="min-h-0 flex-1">
                <DashboardMarkdown title="" content={content} fillContainer />
              </div>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2 border-t p-4">
            <div className="mr-auto min-w-0 text-xs">
              {error && (
                <p className="text-destructive" role="alert">
                  {error}
                </p>
              )}
            </div>
            <Button
              text="Cancel"
              variant="secondary"
              onClick={onCancel}
              disabled={pending}
            />
            <Button
              text="Save"
              variant="primary"
              type="submit"
              disabled={!form.formState.isValid || pending}
              loading={pending}
            />
          </div>
        </form>
      </Dialog.Body>
    </ChartEditorDialog>
  );
}
