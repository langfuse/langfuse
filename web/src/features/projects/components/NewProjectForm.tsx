import { Button } from "@/src/components/ui/button";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/src/components/ui/form";
import { Input } from "@/src/components/ui/input";
import { FormError } from "@/src/components/design-system/FormError/FormError";
import { api, reportTrpcErrorWithoutToast } from "@/src/utils/api";
import { useSession } from "next-auth/react";
import { projectNameSchema } from "@/src/features/auth/lib/projectNameSchema";
import { useFormSubmission } from "@/src/features/form-validation/useFormSubmission";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";

export const NewProjectForm = ({
  orgId,
  onSuccess,
}: {
  orgId: string;
  onSuccess: (projectId: string) => void;
}) => {
  const capture = usePostHogClientCapture();
  const { update: updateSession } = useSession();

  const form = useForm({
    resolver: zodResolver(projectNameSchema),
    defaultValues: {
      name: "",
    },
  });
  const createProjectMutation = api.projects.create.useMutation({
    onSuccess: () => {
      updateSession();
    },
    onError: (error) => reportTrpcErrorWithoutToast(error, "projects"),
  });
  const submission = useFormSubmission(form, {
    area: "projects",
    fallbackError: "Couldn't create the project. Try again.",
    conflictField: "name",
    onSubmit: async (values) => {
      capture("projects:new_form_submit");
      const project = await createProjectMutation.mutateAsync({
        name: values.name,
        orgId,
      });
      onSuccess(project.id);
    },
    onAfterSubmitSuccess: () => form.reset(),
  });

  return (
    <Form {...form}>
      <form
        onSubmit={submission.handleSubmit}
        className="space-y-3"
        data-testid="new-project-form"
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
            e.preventDefault();
            submission.handleSubmit();
          }
        }}
      >
        <FormField
          control={form.control}
          name="name"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Project name</FormLabel>
              <FormControl>
                <Input
                  placeholder="my-llm-project"
                  {...field}
                  data-testid="new-project-name-input"
                />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormError announce message={submission.formError} />
        <Button type="submit" loading={submission.isSubmitting}>
          Create
        </Button>
      </form>
    </Form>
  );
};
