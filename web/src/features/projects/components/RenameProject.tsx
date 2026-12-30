import { Card } from "@/src/components/ui/card";
import { Form } from "@/src/components/design-system/Form/Form";
import { Input } from "@/src/components/design-system/fields/Input/Input";
import { api, reportTrpcErrorWithoutToast } from "@/src/utils/api";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import type * as z from "zod";
import { projectNameSchema } from "@/src/features/auth/lib/projectNameSchema";
import { useFormSubmission } from "@/src/features/form-validation/useFormSubmission";
import Header from "@/src/components/layouts/header";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { LockIcon } from "@langfuse/icons";
import { useQueryProject } from "@/src/features/projects/hooks";
import { useSession } from "next-auth/react";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";

export default function RenameProject() {
  const { update: updateSession } = useSession();
  const { project } = useQueryProject();
  const capture = usePostHogClientCapture();
  const hasAccess = useHasProjectAccess({
    projectId: project?.id,
    scope: "project:update",
  });

  const form = useForm<z.infer<typeof projectNameSchema>>({
    resolver: zodResolver(projectNameSchema),
    defaultValues: {
      name: "",
    },
  });
  const renameProject = api.projects.update.useMutation({
    // Awaited so the session already holds the new name when the form resets.
    onSuccess: () => updateSession(),
    onError: (error) => reportTrpcErrorWithoutToast(error, "projects"),
  });
  const submission = useFormSubmission(form, {
    area: "projects",
    fallbackError: "Couldn't rename the project. Try again.",
    fieldPaths: { newName: "name" },
    conflictField: "name",
    onSubmit: async (values) => {
      if (!project) {
        throw new Error("Rename submitted before the project loaded");
      }
      capture("project_settings:rename_form_submit");
      await renameProject.mutateAsync({
        projectId: project.id,
        newName: values.name,
      });
    },
    onAfterSubmitSuccess: () => form.reset(),
  });
  const newName = form.watch("name");

  return (
    <div>
      <Header title="Project Name" />
      <Card className="mb-4 p-3">
        {newName !== "" ? (
          <p className="text-primary mb-4 text-sm">
            Your Project will be renamed from &quot;
            {project?.name ?? ""}
            &quot; to &quot;
            <b>{newName}</b>&quot;.
          </p>
        ) : (
          <p className="text-primary mb-4 text-sm">
            Your Project is currently named &quot;
            <b>{project?.name ?? ""}</b>
            &quot;.
          </p>
        )}
        <Form
          id="rename-project-form"
          density="compact"
          onSubmit={submission.handleSubmit}
          actions={
            hasAccess
              ? [
                  {
                    id: "save",
                    type: "submit",
                    text: "Save",
                    variant: "secondary",
                    loading: submission.isSubmitting,
                    feedback: submission.submitFeedback,
                  },
                ]
              : []
          }
        >
          <Form.Field control={form.control} name="name" label="Project name">
            {(field) => (
              <div className="relative">
                <Input
                  id={field.id}
                  name={field.name}
                  value={field.value}
                  onBlur={field.onBlur}
                  onChange={field.onChange}
                  ref={field.ref}
                  placeholder={project?.name ?? ""}
                  disabled={!hasAccess}
                  aria-describedby={field.inputDescribedById}
                  aria-invalid={Boolean(field.error)}
                  error={Boolean(field.error)}
                />
                {!hasAccess && (
                  <span title="No access">
                    <LockIcon
                      size="base"
                      __rawClassName="text-muted absolute top-1/2 right-3 -translate-y-1/2 transform"
                    />
                  </span>
                )}
              </div>
            )}
          </Form.Field>
        </Form>
      </Card>
    </div>
  );
}
