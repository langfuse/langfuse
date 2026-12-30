import { useMemo, type ReactNode } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  type AnalyticsIntegrationExportSource,
  type ExportSourceContext,
} from "@langfuse/shared";
import {
  blobStorageIntegrationFormSchema,
  type BlobStorageIntegrationFormSchema,
} from "@/src/features/blobstorage-integration/types";
import { isExportSourceSelectable } from "@/src/features/analytics-integrations/exportSource";
import { type BlobStorageFormValues } from "@/src/features/blobstorage-integration/components/formValues";
import { useBlobStorageDraftForm } from "@/src/features/blobstorage-integration/components/useBlobStorageDraftForm";
import { BlobStorageIntegrationFormView } from "@/src/features/blobstorage-integration/components/BlobStorageIntegrationFormView";
import { useLangfuseCloudRegion } from "@/src/features/organizations/hooks";
import { type RevealableExternalId } from "@/src/ee/features/storage-role-auth/components/types";

// Disposable draft layer. The container mounts one instance per entity
// identity (project + config existence, via React key) after all async
// inputs have resolved. Initial state flows in once through defaultValues;
// edits flow out only through onSubmit. There is deliberately no reset
// logic and no tRPC access here — a stale draft is discarded by remount,
// never patched in place.
export const BlobStorageIntegrationForm = ({
  initialValues,
  exportSourceCtx,
  persistedExportSource,
  crossAccountRoleArn,
  roleAuthRequiresUpgrade = false,
  externalId,
  isSaving,
  onSubmit,
  children,
}: {
  initialValues: BlobStorageFormValues;
  exportSourceCtx: ExportSourceContext;
  persistedExportSource: AnalyticsIntegrationExportSource | null | undefined;
  crossAccountRoleArn: string | null;
  // The deployment offers IAM role auth, but the plan does not.
  roleAuthRequiresUpgrade?: boolean;
  externalId: RevealableExternalId;
  isSaving: boolean;
  // Call `onSaved` with the stored `enabled` once the values are persisted; a
  // failed save never calls it, so the draft stays dirty.
  onSubmit: (
    values: BlobStorageIntegrationFormSchema,
    onSaved: (saved: { enabled: boolean }) => void,
  ) => void;
  // Entity-scoped action buttons (Validate / Run now / Reset) rendered by
  // the container next to Save — they act on the persisted entity, not on
  // this draft. `isDirty` lets them refuse to act while the draft has
  // unsaved edits that the persisted entity does not reflect.
  children?: (state: { isDirty: boolean }) => ReactNode;
}) => {
  const { isLangfuseCloud } = useLangfuseCloudRegion();
  const formSchema = useMemo(
    () =>
      blobStorageIntegrationFormSchema.superRefine((data, ctx) => {
        if (!isExportSourceSelectable(data.exportSource, exportSourceCtx)) {
          ctx.addIssue({
            code: "custom",
            path: ["exportSource"],
            message:
              "This export source is not available on this deployment. Select an available export source to save.",
          });
        }
      }),
    [exportSourceCtx],
  );

  const { values, errors, isDirty, submit, onFieldChange } =
    useBlobStorageDraftForm({
      resolver: zodResolver(formSchema),
      initialValues,
      onSubmit,
    });

  return (
    <BlobStorageIntegrationFormView
      values={values}
      errors={errors}
      isSelfHosted={!isLangfuseCloud}
      exportSourceCtx={exportSourceCtx}
      persistedExportSource={persistedExportSource}
      crossAccountRoleArn={crossAccountRoleArn}
      roleAuthRequiresUpgrade={roleAuthRequiresUpgrade}
      externalId={externalId}
      isSaving={isSaving}
      onSubmit={submit}
      onFieldChange={onFieldChange}
    >
      {children?.({ isDirty })}
    </BlobStorageIntegrationFormView>
  );
};
