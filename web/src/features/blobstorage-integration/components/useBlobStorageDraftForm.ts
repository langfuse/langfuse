import {
  useForm,
  useFormState,
  useWatch,
  type DefaultValues,
  type FieldErrors,
  type FieldValues,
  type Path,
  type PathValue,
  type Resolver,
} from "react-hook-form";
import { type BlobStorageSharedFormValues } from "@/src/features/blobstorage-integration/components/formValues";

function toFieldErrors<T extends FieldValues>(
  errors: FieldErrors<T>,
): Partial<Record<keyof T, string>> {
  const messages: Partial<Record<keyof T, string>> = {};
  for (const key of Object.keys(errors) as (keyof T)[]) {
    const message = errors[key]?.message;
    if (typeof message === "string") messages[key] = message;
  }
  return messages;
}

// Scrolls the first invalid field below the sticky header and focuses it.
function focusFirstInvalidField() {
  requestAnimationFrame(() => {
    const target = document.querySelector<HTMLElement>(
      'form [aria-invalid="true"]',
    );
    if (!target) return;
    const header = document.querySelector("header.sticky");
    const headerHeight = header?.getBoundingClientRect().height ?? 0;
    target.style.scrollMarginTop =
      headerHeight > 0 ? `calc(${headerHeight}px + 1rem)` : "1rem";
    target.focus();
  });
}

// The fields a provider switch clears: a GCS key and an access key secret are
// not interchangeable, and IAM role auth exists only for S3.
function providerSwitchResets(
  currentType: BlobStorageSharedFormValues["type"],
  nextType: BlobStorageSharedFormValues["type"],
): Partial<Pick<BlobStorageSharedFormValues, "secretAccessKey" | "authType">> {
  const resets: Partial<
    Pick<BlobStorageSharedFormValues, "secretAccessKey" | "authType">
  > = {};
  const nextIsGcs = nextType === "GOOGLE_CLOUD_STORAGE";
  const currentIsGcs = currentType === "GOOGLE_CLOUD_STORAGE";
  if (nextIsGcs !== currentIsGcs) resets.secretAccessKey = "";
  if (nextType !== "S3") resets.authType = "ACCESS_KEYS";
  return resets;
}

/**
 * The draft of an export settings form: the current values and field errors, a
 * submit that keeps the stored `enabled` after a save (a save can disable the
 * export), and a field setter that applies the provider-switch resets.
 */
export function useBlobStorageDraftForm<
  TValues extends FieldValues &
    Pick<BlobStorageSharedFormValues, "type" | "enabled">,
  TOutput extends FieldValues,
>({
  resolver,
  initialValues,
  onSubmit,
}: {
  resolver: Resolver<TValues, unknown, TOutput>;
  initialValues: TValues;
  onSubmit: (
    values: TOutput,
    onSaved: (saved: { enabled: boolean }) => void,
  ) => void;
}) {
  const form = useForm<TValues, unknown, TOutput>({
    resolver,
    defaultValues: initialValues as DefaultValues<TValues>,
  });
  const watched = useWatch({ control: form.control });
  const { errors, isDirty, isSubmitted } = useFormState({
    control: form.control,
  });

  // The generic field names need casts: react-hook-form cannot resolve
  // Path<TValues> for an unresolved TValues.
  const setField = (field: keyof TValues, value: unknown) =>
    form.setValue(
      field as Path<TValues>,
      value as PathValue<TValues, Path<TValues>>,
      { shouldDirty: true, shouldValidate: isSubmitted },
    );

  const submit = form.handleSubmit((submittedValues) => {
    const submitted = form.getValues();
    onSubmit(submittedValues, (saved) => {
      form.reset(
        { ...submitted, enabled: saved.enabled },
        { keepValues: true },
      );
      if (saved.enabled !== submitted.enabled) {
        form.setValue(
          "enabled" as Path<TValues>,
          saved.enabled as PathValue<TValues, Path<TValues>>,
        );
      }
    });
  }, focusFirstInvalidField);

  const onFieldChange = <K extends keyof TValues>(
    name: K,
    value: TValues[K],
  ) => {
    if (name === "type") {
      const resets = providerSwitchResets(
        form.getValues("type" as Path<TValues>),
        value as TValues["type"],
      );
      for (const [field, fieldValue] of Object.entries(resets)) {
        setField(field, fieldValue);
      }
    }
    setField(name, value);
  };

  return {
    values: { ...initialValues, ...watched } as TValues,
    errors: toFieldErrors(errors),
    isDirty,
    submit,
    onFieldChange,
  };
}
