import { useId, useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod/v4";

import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { Form } from "@/src/components/design-system/Form/Form";
import type { AsyncAutocompleteOption } from "@/src/components/AsyncAutocompleteInput/AsyncAutocompleteInput";
import { GatewayAppliesToField } from "@/src/features/ai-gateway/components/GatewayAppliesToField/GatewayAppliesToField";
import type {
  GatewayEveryoneOptionOverride,
  GatewayTargetPicker,
} from "@/src/features/ai-gateway/components/GatewayTargetsInput/GatewayTargetsInput";
import { GATEWAY_TARGET_MAX_ASSIGNMENTS } from "@/src/features/ai-gateway/constants/gatewayTargetConstants";
import { createGatewayTargetsFormSchema } from "@/src/features/ai-gateway/types/gatewayTargetAssignment";

function createBulkTargetsFormSchema(subjectPlural: string) {
  return z.object({
    targets: createGatewayTargetsFormSchema({
      emptyMessage: `Select who these ${subjectPlural} apply to`,
      maxTargets: GATEWAY_TARGET_MAX_ASSIGNMENTS,
    }),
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
          <GatewayAppliesToField
            control={form.control}
            name="targets"
            picker={targetPicker}
            everyoneOption={everyoneOption}
          />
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
