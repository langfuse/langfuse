import { useMemo, type ReactNode } from "react";
import {
  type FieldErrors,
  useForm,
  useFormState,
  useWatch,
} from "react-hook-form";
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
import {
  type BlobStorageFieldErrors,
  type BlobStorageFormValues,
} from "@/src/features/blobstorage-integration/components/formValues";
import { BlobStorageIntegrationFormView } from "@/src/features/blobstorage-integration/components/BlobStorageIntegrationFormView";
import { useLangfuseCloudRegion } from "@/src/features/organizations/hooks";
import { type RevealableExternalId } from "@/src/ee/features/storage-role-auth/components/types";

function toFieldErrors(
  errors: FieldErrors<BlobStorageFormValues>,
): BlobStorageFieldErrors {
  const messages: BlobStorageFieldErrors = {};
  for (const key of Object.keys(errors) as (keyof BlobStorageFormValues)[]) {
    const message = errors[key]?.message;
    if (typeof message === "string") messages[key] = message;
  }
  return messages;
}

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
  // Entity-scoped action buttons (Validate / Run Now / Reset) rendered by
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

  const blobStorageForm = useForm<
    BlobStorageFormValues,
    unknown,
    BlobStorageIntegrationFormSchema
  >({
    resolver: zodResolver(formSchema),
    defaultValues: initialValues,
  });

  const values = useWatch({ control: blobStorageForm.control });
  const { errors, isDirty, isSubmitted } = useFormState({
    control: blobStorageForm.control,
  });

  const submit = blobStorageForm.handleSubmit(
    (submittedValues) => {
      const submitted = blobStorageForm.getValues();
      onSubmit(submittedValues, (saved) => {
        blobStorageForm.reset(
          { ...submitted, enabled: saved.enabled },
          { keepValues: true },
        );
        if (saved.enabled !== submitted.enabled) {
          blobStorageForm.setValue("enabled", saved.enabled);
        }
      });
    },
    () => {
      requestAnimationFrame(() => {
        const target = document.querySelector<HTMLElement>(
          '[id^="blob-storage-"][aria-invalid="true"]',
        );
        if (!target) return;
        const header = document.querySelector("header.sticky");
        const headerHeight = header?.getBoundingClientRect().height ?? 0;
        target.style.scrollMarginTop =
          headerHeight > 0 ? `calc(${headerHeight}px + 1rem)` : "1rem";
        target.focus();
      });
    },
  );

  return (
    <BlobStorageIntegrationFormView
      values={{ ...initialValues, ...values }}
      errors={toFieldErrors(errors)}
      isSelfHosted={!isLangfuseCloud}
      exportSourceCtx={exportSourceCtx}
      persistedExportSource={persistedExportSource}
      crossAccountRoleArn={crossAccountRoleArn}
      roleAuthRequiresUpgrade={roleAuthRequiresUpgrade}
      externalId={externalId}
      isSaving={isSaving}
      onSubmit={submit}
      onFieldChange={(name, value) => {
        const setField = (
          field: keyof BlobStorageFormValues,
          fieldValue: BlobStorageFormValues[keyof BlobStorageFormValues],
        ) => {
          blobStorageForm.setValue(field, fieldValue as never, {
            shouldDirty: true,
            shouldValidate: isSubmitted,
          });
        };
        if (name === "type") {
          const nextIsGcs = value === "GOOGLE_CLOUD_STORAGE";
          const currentIsGcs =
            blobStorageForm.getValues("type") === "GOOGLE_CLOUD_STORAGE";
          if (nextIsGcs !== currentIsGcs) {
            setField("secretAccessKey", "");
          }
          if (value !== "S3") {
            setField("authType", "ACCESS_KEYS");
          }
        }
        setField(name, value);
      }}
    >
      {children?.({ isDirty })}
    </BlobStorageIntegrationFormView>
  );
};
