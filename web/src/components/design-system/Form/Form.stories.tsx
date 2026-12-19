import { useState } from "react";
import { useForm } from "react-hook-form";
import { expect, fn, userEvent, within } from "storybook/test";

import preview from "../../../../.storybook/preview";
import { Input } from "@/src/components/design-system/fields/Input/Input";
import { Form, type FormSubmitFeedback } from "./Form";

function FormExample({
  onCancel,
  onSubmit,
  feedback,
}: {
  onCancel: () => void;
  onSubmit: (values: { name: string }) => void;
  feedback?: FormSubmitFeedback | null;
}) {
  const form = useForm<{ name: string }>({
    defaultValues: { name: "" },
  });

  return (
    <Form
      onSubmit={form.handleSubmit((values) => onSubmit(values))}
      actions={[
        { id: "save", type: "submit", text: "Save", feedback },
        {
          id: "cancel",
          type: "button",
          text: "Cancel",
          variant: "ghost",
          onClick: onCancel,
        },
      ]}
    >
      <Form.Field control={form.control} name="name" label="Name">
        {(field) => (
          <Input
            id={field.id}
            name={field.name}
            value={field.value}
            onBlur={field.onBlur}
            onChange={field.onChange}
            ref={field.ref}
            aria-describedby={field.inputDescribedById}
            aria-invalid={Boolean(field.error)}
            error={Boolean(field.error)}
          />
        )}
      </Form.Field>
    </Form>
  );
}

const onCancel = fn();
const onSubmit = fn();

const meta = preview.meta({
  component: FormExample,
  args: { onCancel, onSubmit },
});

export const Default = meta.story({});

export const Submits = meta.story({
  name: "(Test) Submits",
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    onSubmit.mockClear();

    await userEvent.type(canvas.getByLabelText("Name"), "PostHog");
    await userEvent.click(canvas.getByRole("button", { name: "Save" }));

    await expect(onSubmit).toHaveBeenCalledWith({ name: "PostHog" });
  },
});

export const SubmitSuccess = meta.story({
  name: "(Test) Confirms a submit without resizing the button",
  render: function SubmitSuccessStory(args) {
    const [feedback, setFeedback] = useState<FormSubmitFeedback | null>(null);
    return (
      <FormExample
        {...args}
        feedback={feedback}
        onSubmit={(values) => {
          args.onSubmit(values);
          setFeedback({ variant: "success", text: "Saved" });
        }}
      />
    );
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const save = canvas.getByRole("button", { name: "Save" });
    const widthBeforeSubmit = save.getBoundingClientRect().width;

    await userEvent.click(save);

    await expect(canvas.getByRole("status")).toHaveTextContent("Saved");
    await expect(canvas.getByRole("button", { name: "Save" })).toBe(save);
    await expect(save.getBoundingClientRect().width).toBe(widthBeforeSubmit);
  },
});

export const SubmitError = meta.story({
  name: "(Test) Shows a form-level submit error",
  args: {
    feedback: { variant: "error", text: "Couldn't save. Try again." },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(canvas.getByRole("alert")).toHaveTextContent(
      "Couldn't save. Try again.",
    );
    await expect(canvas.getByRole("status")).toBeEmptyDOMElement();
  },
});
