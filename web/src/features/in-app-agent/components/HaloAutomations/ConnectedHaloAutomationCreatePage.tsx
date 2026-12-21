"use client";

import { useState } from "react";
import { useRouter } from "next/router";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { api } from "@/src/utils/api";
import { ConnectedHaloAutomationsShell } from "./ConnectedHaloAutomationsShell";
import { HaloAutomationForm } from "./components/HaloAutomationForm/HaloAutomationForm";
import { getHaloAutomationTemplates } from "./fns/getHaloAutomationTemplates";

export function ConnectedHaloAutomationCreatePage() {
  return (
    <ConnectedHaloAutomationsShell
      title="New Halo automation"
      nestedBreadcrumbName="New automation"
    >
      {({ projectId, overviewHref }) => (
        <ConnectedHaloAutomationCreateContent
          key={projectId}
          projectId={projectId}
          overviewHref={overviewHref}
        />
      )}
    </ConnectedHaloAutomationsShell>
  );
}

function ConnectedHaloAutomationCreateContent({
  projectId,
  overviewHref,
}: {
  projectId: string;
  overviewHref: string;
}) {
  const router = useRouter();
  const utils = api.useUtils();
  const canManage = useHasProjectAccess({
    projectId,
    scope: "haloAutomations:CUD",
  });
  const templateId =
    typeof router.query.template === "string" ? router.query.template : null;
  const selectedTemplate = templateId
    ? getHaloAutomationTemplates().find(
        (template) => template.id === templateId,
      )
    : undefined;

  const [defaultTimeZone] = useState(
    () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
  );

  const create = api.inAppAgent.automations.create.useMutation({
    onSuccess: async (created) => {
      await utils.inAppAgent.automations.invalidate();
      await router.push(`${overviewHref}/${encodeURIComponent(created.id)}`);
    },
  });

  if (!canManage) {
    return (
      <div className="text-muted-foreground p-6 text-sm">
        You do not have permission to create Halo automations in this project.
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-3xl">
      <HaloAutomationForm
        key={selectedTemplate?.id ?? "scratch"}
        mode="create"
        readOnly={false}
        initialValues={{
          name: selectedTemplate?.name ?? "",
          triggers: selectedTemplate
            ? [...selectedTemplate.triggers]
            : ["0 9 * * *"],
          timeZone: defaultTimeZone,
          instruction: selectedTemplate?.instruction ?? "",
        }}
        error={create.error?.message}
        isSaving={create.isPending}
        onCancel={() => {
          router.push(overviewHref);
        }}
        onSubmit={(config) => {
          create.mutate({ ...config, projectId });
        }}
      />
    </div>
  );
}
