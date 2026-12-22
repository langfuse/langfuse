# Form validation and feedback

Every form validates on the client, shows server validation errors on the fields that caused them, keeps every other failure inline as plain language, and confirms success in place. No toasts, and never raw error text or JSON.

## The default pattern

1. Validate with `react-hook-form` and `zodResolver`. Reuse the Zod schema the tRPC procedure uses for its input, or a field schema exported next to it, so the client rejects what the server would.
2. Replace the mutation's default error handler so it does not toast: `useMutation({ onError: (error) => reportTrpcErrorWithoutToast(error, area) })`.
3. Submit through `useFormSubmission`. It maps server validation issues onto fields with `setError`, turns everything else into one readable form-level error, and exposes a short success confirmation.
4. With the design-system `Form`, pass `submission.submitFeedback` as the submit action's `feedback`: it shows the form-level error or a brief "Saved" next to the actions. Forms built from other primitives render `submission.formError` with `FormError announce` next to the submit button.

```tsx
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";

import { Form } from "@/src/components/design-system/Form/Form";
import { useFormSubmission } from "@/src/features/form-validation/useFormSubmission";
import { api, reportTrpcErrorWithoutToast } from "@/src/utils/api";

// Ideally exported from the module that defines the procedure's input.
const projectNameSchema = z.object({
  name: z.string().min(3, "Must have at least 3 characters").max(60),
});

export function RenameProjectForm({ projectId }: { projectId: string }) {
  const form = useForm<z.infer<typeof projectNameSchema>>({
    resolver: zodResolver(projectNameSchema),
    defaultValues: { name: "" },
  });
  const renameProject = api.projects.update.useMutation({
    onError: (error) => reportTrpcErrorWithoutToast(error, "projects"),
  });
  const submission = useFormSubmission(form, {
    area: "projects",
    fallbackError: "Couldn't rename the project. Try again.",
    // The procedure calls the field `newName`; the form calls it `name`.
    fieldPaths: { newName: "name" },
    onSubmit: async (values) => {
      await renameProject.mutateAsync({ projectId, newName: values.name });
    },
    // Keeps the saved name as the new default; see "Success" for why it is not in onSubmit.
    onAfterSubmitSuccess: () => form.reset(form.getValues()),
  });

  return (
    <Form
      onSubmit={submission.handleSubmit}
      actions={[
        {
          id: "save",
          type: "submit",
          text: "Save",
          loading: submission.isSubmitting,
          feedback: submission.submitFeedback,
        },
      ]}
    >
      <Form.InputField
        control={form.control}
        name="name"
        label="Project name"
      />
    </Form>
  );
}
```

Forms built from the legacy `ui/form` primitives work the same way: keep `FormField` + `FormMessage` for fields, pass `submission.handleSubmit` to `<form onSubmit>`, and render `<FormError announce message={submission.formError} />` above the submit button.

## How errors are routed

- **Client validation** runs through the resolver before `onSubmit`. In the browser, Zod's built-in English ("Too small: expected string to have >=1 characters") is replaced with plain language ("This field is required."). A message set on the schema, such as `.min(3, "Must have at least 3 characters")`, always wins, so write one when the generic copy is not specific enough.
- **Server validation issues** (tRPC `BAD_REQUEST` with Zod issues) land on the top-level field named by the first segment of the issue path. A deeper issue names its nested part in the message, so `filter.0.value` shows "Value: This field is required." on the `filter` control. Use `fieldPaths` when the request shape differs from the form, for example `{ newName: "name" }` or `{ "config.scoreName": "scoreName" }`; entries can also target a rendered nested field. Map a path to `null` to keep it form-level, which you should do for fields that render no message.
- **A conflict** (tRPC `CONFLICT`, such as a name that is already taken) lands on the field named by `conflictField`, e.g. `conflictField: "name"`.
- **Issues without a matching field** and **every other failure** (conflicts, permission errors, server errors) become `submission.formError`: readable lines such as `Project ID: This field is required.`, the server's own message when it is safe to show, or `fallbackError`.
- **Surfaces that cover the form**, such as a confirmation dialog, render `submission.errorSummary` instead: it lists every problem from the last submit, including the ones shown on fields. Both are cleared when the user submits again.
- **A form that unmounts before its request fails**, for example a dialog closed while saving, has nowhere to show the error, so the hook falls back to an error toast.
- **Cross-field client checks** that need more than the resolver can throw a `ZodError` from `onSubmit` (for example by calling a shared schema's `.parse`); its issues are routed the same way.
- **Sentry**: validation failures are expected and are not reported. tRPC failures are reported by the mutation's `onError`; anything else thrown from `onSubmit` is reported with `area`.

## Success

After `onSubmit` resolves without leaving field errors, `submission.submitFeedback` holds a success note (default text "Saved", set with the `successText` option) for a moment. The design-system `Form` shows it with a check icon next to the submit button, whose label and size stay the same. Forms that close or navigate on success can ignore it. Do not add a success toast for a result the user can see.

Reset the form in `onAfterSubmitSuccess`, not in `onSubmit`. react-hook-form marks the form as submitted after `onSubmit` returns, which undoes a reset made there and makes every later keystroke run validation.

## Rules

- `onSubmit` returning normally counts as success and shows "Saved", even if an edit made while the request was in flight added a field error. A client-side check inside `onSubmit` must throw instead of returning: `throw createFieldError("timeScope", "Select at least one.")` shows the message on that field without counting as a success.
- Never render `error.message` from a mutation directly; it can be a JSON-serialized Zod issue list. Use `useFormSubmission`, or `formatActionError` / `formatInlineActionError` for non-form actions.
- Do not disable a submit button just because a field is empty or invalid; let validation explain what is missing. Disable only for permissions (with `DisabledActionTooltip`) or while submitting.
- Keep form copy in sentence case, without blame or exclamation marks, as described in [error and success feedback](error-feedback.md).
