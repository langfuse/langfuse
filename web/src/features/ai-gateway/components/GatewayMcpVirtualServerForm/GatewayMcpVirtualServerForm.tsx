import { zodResolver } from "@hookform/resolvers/zod";
import { useId, useMemo } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod/v4";

import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Button } from "@/src/components/design-system/Button/Button";
import { DisabledActionTooltip } from "@/src/components/design-system/DisabledActionTooltip/DisabledActionTooltip";
import { Form } from "@/src/components/design-system/Form/Form";
import { Stepper } from "@/src/components/design-system/Stepper/Stepper";
import { Textarea } from "@/src/components/design-system/fields/Textarea/Textarea";
import { ConnectedGatewayMcpVirtualSourcesTable } from "@/src/features/ai-gateway/components/GatewayMcpVirtualSourcesTable/ConnectedGatewayMcpVirtualSourcesTable";
import {
  GATEWAY_MCP_SERVER_NAME_MAX_LENGTH,
  GATEWAY_MCP_VIRTUAL_MAX_SOURCES,
} from "@/src/features/ai-gateway/constants/gatewayMcpServers";
import { buildGatewayMcpEndpointUrl } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayMcpEndpointUrl";
import {
  type GatewayMcpSelectableSourceRow,
  GatewayMcpServerNameSchema,
  GatewayMcpVirtualInstructionsSchema,
  type GatewayMcpVirtualServerSourceInput,
  isWithinVirtualSourcesSizeLimit,
} from "@/src/features/ai-gateway/types/gatewayMcpServer";

const virtualServerDraftSourceSchema = z.object({
  serverId: z.string().min(1),
  serverName: z.string().min(1),
  tools: z.array(z.string()),
});

function createFormSchema(mode: "create" | "edit") {
  if (mode === "edit") {
    return z.object({
      name: z.string().trim().min(1),
      instructions: GatewayMcpVirtualInstructionsSchema,
      sources: z.array(virtualServerDraftSourceSchema),
    });
  }

  return z.object({
    name: GatewayMcpServerNameSchema,
    instructions: GatewayMcpVirtualInstructionsSchema,
    sources: z
      .array(virtualServerDraftSourceSchema)
      .min(1, "Add at least one MCP server.")
      .max(
        GATEWAY_MCP_VIRTUAL_MAX_SOURCES,
        `Virtual servers can include at most ${GATEWAY_MCP_VIRTUAL_MAX_SOURCES} MCP servers.`,
      )
      .superRefine((sources, ctx) => {
        const empty = sources.find((s) => s.tools.length === 0);
        if (empty) {
          ctx.addIssue({
            code: "custom",
            message: `Select at least one tool from ${empty.serverName}.`,
          });
        }
        if (!isWithinVirtualSourcesSizeLimit(sources)) {
          ctx.addIssue({
            code: "custom",
            message:
              "Selected tools exceed the maximum virtual server configuration size. Remove some tools and try again.",
          });
        }
      }),
  });
}

export type GatewayMcpVirtualServerFormDraft = {
  name: string;
  instructions: string;
  sources: Array<{ serverId: string; serverName: string; tools: string[] }>;
};

export type GatewayMcpVirtualServerFormSubmitValues = {
  name: string;
  instructions: string | null;
  sources: GatewayMcpVirtualServerSourceInput[];
};

export type GatewayMcpVirtualServerFormProps = {
  mode: "create" | "edit";
  organizationId: string;
  gatewayBaseUrl: string;
  initialValues: GatewayMcpVirtualServerFormDraft;
  selectableServers?: readonly GatewayMcpSelectableSourceRow[];
  isLoadingSelectableServers?: boolean;
  readOnly?: boolean;
  isSubmitting: boolean;
  errorMessage: string | null;
  savedNotice?: boolean;
  cancelHref?: string;
  onSubmit: (values: GatewayMcpVirtualServerFormSubmitValues) => void;
};

export function GatewayMcpVirtualServerForm({
  mode,
  organizationId,
  gatewayBaseUrl,
  initialValues,
  selectableServers = [],
  isLoadingSelectableServers = false,
  readOnly = false,
  isSubmitting,
  errorMessage,
  savedNotice = false,
  cancelHref,
  onSubmit,
}: GatewayMcpVirtualServerFormProps) {
  const formId = useId();
  const schema = useMemo(() => createFormSchema(mode), [mode]);

  const form = useForm<GatewayMcpVirtualServerFormDraft>({
    resolver: zodResolver(schema),
    defaultValues: initialValues,
    mode: "onChange",
  });

  const watchedName = form.watch("name");
  const watchedSources = form.watch("sources");
  const isDirty = form.formState.isDirty;
  const endpointUrl = buildGatewayMcpEndpointUrl(
    gatewayBaseUrl,
    watchedName.trim() || "<name>",
  );

  const validation = schema.safeParse(form.getValues());
  const firstValidationError = validation.success
    ? null
    : (validation.error.issues[0]?.message ?? "Complete required fields.");
  const submitDisabledReason =
    mode === "edit" && !isDirty ? "No unsaved changes." : firstValidationError;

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
      text={mode === "create" ? "Create virtual server" : "Save"}
      loading={isSubmitting}
      disabled={Boolean(submitDisabledReason)}
    />
  );

  const identityFields = (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-1.5">
        <div className="max-w-sm">
          <Form.InputField
            control={form.control}
            name="name"
            label="Name"
            placeholder="e.g. support-tools"
            maxLength={GATEWAY_MCP_SERVER_NAME_MAX_LENGTH}
            disabled={readOnly || mode === "edit"}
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
        control={form.control}
        name="instructions"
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
            value={field.value}
            placeholder="Optional. e.g. Use these tools to triage support tickets. Never change issue state."
            disabled={readOnly}
            onChange={(e) => field.onChange(e.target.value)}
          />
        )}
      </Form.Field>
    </div>
  );

  return (
    <form
      id={formId}
      onSubmit={handleSubmit}
      className="flex min-h-0 flex-1 flex-col"
    >
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
        <div className="flex max-w-4xl flex-col gap-6">
          {errorMessage ? (
            <Banner
              variant="error"
              title={
                mode === "create"
                  ? "Could not create virtual server"
                  : "Could not save changes"
              }
            >
              {errorMessage}
            </Banner>
          ) : null}

          {mode === "create" ? (
            <>
              <Stepper
                number={1}
                title="Servers and tools"
                description="Add the servers to include, then choose which of their tools clients see."
                variant="filled"
                size="md"
                isCollapsible={false}
              >
                <div className="pt-1">
                  <ConnectedGatewayMcpVirtualSourcesTable
                    tableName="gateway-mcp-virtual-create-sources"
                    organizationId={organizationId}
                    sources={watchedSources}
                    selectableServers={selectableServers}
                    isLoadingServers={isLoadingSelectableServers}
                    canEdit={!readOnly}
                    onChangeSources={(next) =>
                      form.setValue("sources", next, {
                        shouldDirty: true,
                        shouldValidate: true,
                      })
                    }
                  />
                </div>
              </Stepper>

              <Stepper
                number={2}
                title="Name it"
                variant="filled"
                size="md"
                isCollapsible={false}
              >
                <div className="max-w-3xl pt-2">{identityFields}</div>
              </Stepper>
            </>
          ) : (
            <div className="max-w-3xl">{identityFields}</div>
          )}
        </div>
      </div>

      {!readOnly ? (
        <div className="flex shrink-0 items-center justify-end gap-2 border-t px-6 py-3">
          {mode === "edit" && savedNotice && !isDirty ? (
            <span className="text-muted-foreground text-xs">Saved</span>
          ) : null}

          {mode === "create" && cancelHref ? (
            <Button variant="ghost" text="Cancel" href={cancelHref} />
          ) : null}

          {mode === "edit" ? (
            <Button
              type="button"
              variant="ghost"
              text="Cancel"
              disabled={!isDirty || isSubmitting}
              onClick={() => form.reset(initialValues)}
            />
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
    </form>
  );
}
