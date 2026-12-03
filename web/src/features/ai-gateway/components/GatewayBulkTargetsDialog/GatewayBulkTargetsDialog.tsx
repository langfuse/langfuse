import { useId, useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";

import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { Form } from "@/src/components/design-system/Form/Form";
import { FormField } from "@/src/components/design-system/FormField/FormField";
import type { AsyncAutocompleteOption } from "@/src/components/AsyncAutocompleteInput/AsyncAutocompleteInput";
import {
  GatewayTargetsInput,
  type GatewayEveryoneOptionOverride,
  type GatewayTargetPicker,
} from "@/src/features/ai-gateway/components/GatewayTargetsInput/GatewayTargetsInput";
import { GATEWAY_GUARDRAIL_MAX_TARGETS } from "@/src/features/ai-gateway/constants/gatewayGuardrails";

function createBulkTargetsFormSchema(subjectPlural: string) {
  return z.object({
    targets: z
      .array(z.custom<AsyncAutocompleteOption>())
      .min(1, `Select who these ${subjectPlural} apply to`)
      .max(
        GATEWAY_GUARDRAIL_MAX_TARGETS,
        `Select at most ${GATEWAY_GUARDRAIL_MAX_TARGETS} targets`,
      ),
  });
}

type BulkTargetsFormValues = z.infer<
  ReturnType<typeof createBulkTargetsFormSchema>
>;

export type GatewayBulkTargetsDialogProps = {
  selectedCount: number;
  initialTargets: AsyncAutocompleteOption[];
  targetPicker: GatewayTargetPicker;
  everyoneOption?: GatewayEveryoneOptionOverride;
  subjectSingular?: string;
  subjectPlural?: string;
  isSubmitting: boolean;
  errorMessage: string | null;
  onSubmit: (targets: AsyncAutocompleteOption[]) => void;
};

export function GatewayBulkTargetsDialog({
  selectedCount,
  initialTargets,
  targetPicker,
  everyoneOption,
  subjectSingular = "guardrail",
  subjectPlural = "guardrails",
  isSubmitting,
  errorMessage,
  onSubmit,
}: GatewayBulkTargetsDialogProps) {
  const formId = useId();
  const resolver = useMemo(
    () => zodResolver(createBulkTargetsFormSchema(subjectPlural)),
    [subjectPlural],
  );
  const form = useForm<BulkTargetsFormValues>({
    resolver,
    defaultValues: { targets: initialTargets },
    mode: "onChange",
  });

  const handleValidSubmit = (values: BulkTargetsFormValues) => {
    onSubmit(values.targets);
  };

  const countLabel =
    selectedCount === 1
      ? `1 selected ${subjectSingular}`
      : `${selectedCount} selected ${subjectPlural}`;

  return (
    <Dialog
      title="Set applies to"
      size="md"
      noCapture
      actions={[
        {
          label: "Save changes",
          type: "submit",
          form: formId,
          loading: isSubmitting,
          disabled: !form.formState.isValid,
        },
      ]}
    >
      <Dialog.Body>
        <Form
          id={formId}
          density="compact"
          actions={[]}
          onSubmit={form.handleSubmit(handleValidSubmit)}
        >
          <p className="text-muted-foreground text-sm">
            Replaces who {countLabel} apply to.
          </p>
          <FormField control={form.control} name="targets" label="Applies to">
            {({ id, inputDescribedById, error, value, onChange }) => (
              <GatewayTargetsInput
                id={id}
                describedById={inputDescribedById}
                value={value}
                onChange={onChange}
                picker={targetPicker}
                everyoneOption={everyoneOption}
                error={Boolean(error)}
              />
            )}
          </FormField>
          {errorMessage !== null ? (
            <Banner variant="error" title="Targets could not be updated">
              {errorMessage}
            </Banner>
          ) : null}
        </Form>
      </Dialog.Body>
    </Dialog>
  );
}
