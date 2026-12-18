import { zodResolver } from "@hookform/resolvers/zod";
import { type ReactNode, useId } from "react";
import { type Control, type FieldPath, useForm } from "react-hook-form";
import { z } from "zod/v4";

import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Button } from "@/src/components/design-system/Button/Button";
import { DisabledActionTooltip } from "@/src/components/design-system/DisabledActionTooltip/DisabledActionTooltip";
import { Form } from "@/src/components/design-system/Form/Form";
import { Stepper } from "@/src/components/design-system/Stepper/Stepper";
import { Textarea } from "@/src/components/design-system/fields/Textarea/Textarea";
import { GATEWAY_MCP_SERVER_NAME_MAX_LENGTH } from "@/src/features/ai-gateway/constants/gatewayMcpServers";
import { buildGatewayMcpEndpointUrl } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayMcpEndpointUrl";
import {
  GatewayMcpServerNameSchema,
  GatewayMcpVirtualInstructionsSchema,
  GatewayMcpVirtualServerCreateSourcesInputSchema,
  type GatewayMcpVirtualServerSourceInput,
  type GatewayMcpVirtualServerSourceRow,
} from "@/src/features/ai-gateway/types/gatewayMcpServer";

const createVirtualServerFormSchema = z.object({
  name: GatewayMcpServerNameSchema,
  instructions: GatewayMcpVirtualInstructionsSchema,
  sources: GatewayMcpVirtualServerCreateSourcesInputSchema,
});

const editVirtualServerFormSchema = z.object({
  name: z.string().trim().min(1),
  instructions: GatewayMcpVirtualInstructionsSchema,
});

export type GatewayMcpVirtualServerCreateDraft = {
  name: string;
  instructions: string;
  sources: GatewayMcpVirtualServerSourceRow[];
};

export type GatewayMcpVirtualServerCreateSubmitValues = {
  name: string;
  instructions: string | null;
  sources: GatewayMcpVirtualServerSourceInput[];
};

export type GatewayMcpVirtualServerEditSubmitValues = {
  instructions: string | null;
};

export type GatewayMcpVirtualServerFormProps = {
  gatewayBaseUrl: string;
  initialValues: GatewayMcpVirtualServerCreateDraft;
  readOnly?: boolean;
  isSubmitting: boolean;
  errorMessage: string | null;
  cancelHref?: string;
  renderSources: (params: {
    sources: GatewayMcpVirtualServerSourceRow[];
    onChangeSources: (next: GatewayMcpVirtualServerSourceRow[]) => void;
  }) => ReactNode;
  onSubmit: (values: GatewayMcpVirtualServerCreateSubmitValues) => void;
};

export function GatewayMcpVirtualServerForm({
  gatewayBaseUrl,
  initialValues,
  readOnly = false,
  isSubmitting,
  errorMessage,
  cancelHref,
  renderSources,
  onSubmit,
}: GatewayMcpVirtualServerFormProps) {
  const formId = useId();
  const form = useForm<GatewayMcpVirtualServerCreateDraft>({
    resolver: zodResolver(createVirtualServerFormSchema) as never,
    defaultValues: initialValues,
    mode: "onChange",
  });

  const watchedName = form.watch("name");
  const watchedSources = form.watch("sources");
  const endpointUrl = buildGatewayMcpEndpointUrl(gatewayBaseUrl, watchedName);

  const validation = createVirtualServerFormSchema.safeParse({
    name: watchedName,
    instructions: form.watch("instructions"),
    sources: watchedSources,
  });
  const submitDisabledReason = validation.success
    ? null
    : (validation.error.issues[0]?.message ?? "Complete required fields.");

  const handleSubmit = form.handleSubmit((values) => {
    const instructions = values.instructions.trim();
    onSubmit({
      name: values.name.trim(),
      instructions: instructions.length > 0 ? instructions : null,
      sources: values.sources.map(({ serverId, tools }) => ({
        serverId,
        tools,
      })),
    });
  });

  const submitButton = (
    <Button
      type="submit"
      form={formId}
      text="Create virtual server"
      loading={isSubmitting}
      disabled={Boolean(submitDisabledReason)}
    />
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
        <div className="flex w-full flex-col gap-6">
          {errorMessage ? (
            <Banner variant="error" title="Could not create virtual server">
              {errorMessage}
            </Banner>
          ) : null}

          <Stepper
            number={1}
            title="Servers and tools"
            variant="filled"
            size="md"
            isCollapsible={false}
          >
            {renderSources({
              sources: watchedSources,
              onChangeSources: (next) =>
                form.setValue("sources", next, {
                  shouldDirty: true,
                  shouldValidate: true,
                }),
            })}
          </Stepper>

          <form id={formId} onSubmit={handleSubmit}>
            <Stepper
              number={2}
              title="Name it"
              variant="filled"
              size="md"
              isCollapsible={false}
            >
              <div className="pt-2">
                <VirtualServerIdentityFields
                  control={form.control}
                  nameField="name"
                  instructionsField="instructions"
                  endpointUrl={endpointUrl}
                  nameDisabled={readOnly}
                  instructionsDisabled={readOnly}
                />
              </div>
            </Stepper>
          </form>
        </div>
      </div>

      {!readOnly ? (
        <div className="flex shrink-0 items-center justify-end gap-2 border-t px-6 py-3">
          {cancelHref ? (
            <Button variant="ghost" text="Cancel" href={cancelHref} />
          ) : null}
          {submitDisabledReason && !isSubmitting ? (
            <DisabledActionTooltip label={submitDisabledReason}>
              {submitButton}
            </DisabledActionTooltip>
          ) : (
            submitButton
          )}
        </div>
      ) : null}
    </div>
  );
}

function GatewayMcpVirtualServerSettingsForm({
  gatewayBaseUrl,
  initialValues,
  readOnly = false,
  isSubmitting,
  errorMessage,
  savedNotice = false,
  onSubmit,
}: {
  gatewayBaseUrl: string;
  initialValues: { name: string; instructions: string };
  readOnly?: boolean;
  isSubmitting: boolean;
  errorMessage: string | null;
  savedNotice?: boolean;
  onSubmit: (values: GatewayMcpVirtualServerEditSubmitValues) => void;
}) {
  const formId = useId();
  const form = useForm<{ name: string; instructions: string }>({
    resolver: zodResolver(editVirtualServerFormSchema),
    defaultValues: initialValues,
    mode: "onChange",
  });

  const watchedName = form.watch("name");
  const watchedInstructions = form.watch("instructions");
  const isDirty = form.formState.isDirty;
  const endpointUrl = buildGatewayMcpEndpointUrl(gatewayBaseUrl, watchedName);

  const validation = editVirtualServerFormSchema.safeParse({
    name: watchedName,
    instructions: watchedInstructions,
  });
  const submitDisabledReason = getEditSubmitDisabledReason(isDirty, validation);

  const handleSubmit = form.handleSubmit((values) => {
    const instructions = values.instructions.trim();
    onSubmit({
      instructions: instructions.length > 0 ? instructions : null,
    });
  });

  const submitButton = (
    <Button
      type="submit"
      form={formId}
      text="Save"
      loading={isSubmitting}
      disabled={Boolean(submitDisabledReason)}
    />
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
        <div className="flex w-full flex-col gap-6">
          {errorMessage ? (
            <Banner variant="error" title="Could not save changes">
              {errorMessage}
            </Banner>
          ) : null}

          <form id={formId} onSubmit={handleSubmit}>
            <VirtualServerIdentityFields
              control={form.control}
              nameField="name"
              instructionsField="instructions"
              endpointUrl={endpointUrl}
              nameDisabled
              instructionsDisabled={readOnly}
            />
          </form>
        </div>
      </div>

      {!readOnly ? (
        <div className="flex shrink-0 items-center justify-end gap-2 border-t px-6 py-3">
          {savedNotice && !isDirty ? (
            <span className="text-muted-foreground text-xs">Saved</span>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            text="Cancel"
            disabled={!isDirty || isSubmitting}
            onClick={() => form.reset(initialValues)}
          />
          {submitDisabledReason && !isSubmitting ? (
            <DisabledActionTooltip label={submitDisabledReason}>
              {submitButton}
            </DisabledActionTooltip>
          ) : (
            submitButton
          )}
        </div>
      ) : null}
    </div>
  );
}

function getEditSubmitDisabledReason(
  isDirty: boolean,
  validation: ReturnType<typeof editVirtualServerFormSchema.safeParse>,
): string | null {
  if (!isDirty) return "No unsaved changes.";
  if (validation.success) return null;
  return validation.error.issues[0]?.message ?? "Complete required fields.";
}

function VirtualServerIdentityFields<
  T extends { name: string; instructions: string },
>({
  control,
  nameField,
  instructionsField,
  endpointUrl,
  nameDisabled,
  instructionsDisabled,
}: {
  control: Control<T>;
  nameField: FieldPath<T>;
  instructionsField: FieldPath<T>;
  endpointUrl: string;
  nameDisabled: boolean;
  instructionsDisabled: boolean;
}) {
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-1.5">
        <div className="max-w-sm">
          <Form.InputField
            control={control}
            name={nameField}
            label="Name"
            placeholder="e.g. support-tools"
            maxLength={GATEWAY_MCP_SERVER_NAME_MAX_LENGTH}
            disabled={nameDisabled}
            noCapture
          />
        </div>
        <div className="text-muted-foreground flex flex-wrap items-center gap-1.5 text-xs">
          <span>Endpoint</span>
          <span className="ph-no-capture inline-flex max-w-full min-w-0">
            <Badge color="filled" size="sm" text={endpointUrl} />
          </span>
        </div>
      </div>

      <Form.Field
        control={control}
        name={instructionsField}
        label="Instructions"
        description={[
          { type: "text", text: "Sent to clients as the server's " },
          { type: "code", text: "instructions" },
          { type: "text", text: " when they connect." },
        ]}
      >
        {(field) => (
          <Textarea
            aria-label="Instructions"
            value={String(field.value ?? "")}
            placeholder="Optional. e.g. Use these tools to triage support tickets. Never change issue state."
            disabled={instructionsDisabled}
            onChange={(e) => field.onChange(e.target.value)}
          />
        )}
      </Form.Field>
    </div>
  );
}

GatewayMcpVirtualServerForm.Settings = GatewayMcpVirtualServerSettingsForm;
