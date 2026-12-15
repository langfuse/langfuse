import { Card } from "@/src/components/ui/card";
import { Input } from "@/src/components/ui/input";
import { api, reportTrpcErrorWithoutToast } from "@/src/utils/api";
import type * as z from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormMessage,
} from "@/src/components/ui/form";
import Header from "@/src/components/layouts/header";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { LockIcon } from "@langfuse/icons";
import { useQueryProject } from "@/src/features/projects/hooks";
import { useSession } from "next-auth/react";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { projectRetentionSchema } from "@/src/features/auth/lib/projectRetentionSchema";
import { LockedActionButton } from "@/src/features/plan-locks/components/LockedActionButton/LockedActionButton";
import { useHasEntitlement } from "@/src/features/entitlements/hooks";

export default function ConfigureRetention() {
  const { update: updateSession } = useSession();
  const { project } = useQueryProject();
  const capture = usePostHogClientCapture();
  const hasAccess = useHasProjectAccess({
    projectId: project?.id,
    scope: "project:update",
  });
  const hasEntitlement = useHasEntitlement("data-retention");

  const form = useForm({
    resolver: zodResolver(projectRetentionSchema),
    defaultValues: {
      retention: project?.retentionDays ?? 0,
    },
  });
  const setRetention = api.projects.setRetention.useMutation({
    onSuccess: (_) => {
      updateSession();
    },
    onError: (error) => form.setError("retention", { message: error.message }),
  });

  function onSubmit(values: z.infer<typeof projectRetentionSchema>) {
    if (!hasAccess || !project) return;
    capture("project_settings:retention_form_submit");
    setRetention
      .mutateAsync({
        projectId: project.id,
        retention: values.retention || null, // Fallback to null for indefinite retention
      })
      .then(() => {
        form.reset();
      })
      .catch((error) => reportTrpcErrorWithoutToast(error, "projects"));
  }

  return (
    <div>
      <Header title="Data Retention" />
      <Card className="mb-4 p-3">
        <p className="text-primary mb-4 text-sm">
          Data retention automatically deletes events older than the specified
          number of days. The value must be 0 or at least 3 days. Set to 0 to
          retain data indefinitely. The deletion happens asynchronously, i.e.
          event may be available for a while after they expired.
        </p>
        {Boolean(form.getValues().retention) &&
          form.getValues().retention !== project?.retentionDays && (
            <p className="text-primary mb-4 text-sm">
              Your Project&#39;s retention will be set from &quot;
              {project?.retentionDays ?? "Indefinite"}
              &quot; to &quot;
              {Number(form.watch("retention")) === 0
                ? "Indefinite"
                : Number(form.watch("retention"))}
              &quot; days.
            </p>
          )}
        {!(
          Boolean(form.getValues().retention) &&
          form.getValues().retention !== project?.retentionDays
        ) &&
          !Boolean(project?.retentionDays) && (
            <p className="text-primary mb-4 text-sm">
              Your Project retains data indefinitely.
            </p>
          )}
        {!(
          Boolean(form.getValues().retention) &&
          form.getValues().retention !== project?.retentionDays
        ) &&
          Boolean(project?.retentionDays) && (
            <p className="text-primary mb-4 text-sm">
              Your Project&#39;s current retention is &quot;
              {project?.retentionDays ?? ""}
              &quot; days.
            </p>
          )}
        <Form {...form}>
          <form
            onSubmit={form.handleSubmit(onSubmit)}
            className="flex-1"
            id="set-retention-project-form"
          >
            <FormField
              control={form.control}
              name="retention"
              render={({ field }) => (
                <FormItem>
                  <FormControl>
                    <div className="relative">
                      <Input
                        type="number"
                        step="1"
                        placeholder={project?.retentionDays?.toString() ?? ""}
                        {...field}
                        value={(field.value as number) ?? ""}
                        className="flex-1"
                        disabled={!hasAccess || !hasEntitlement}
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
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <div className="mt-4">
              <LockedActionButton
                lock="data-retention"
                variant="secondary"
                hasAccess={hasAccess}
                loading={setRetention.isPending}
                disabled={form.getValues().retention === null}
                type="submit"
              >
                Save
              </LockedActionButton>
            </div>
          </form>
        </Form>
      </Card>
    </div>
  );
}
