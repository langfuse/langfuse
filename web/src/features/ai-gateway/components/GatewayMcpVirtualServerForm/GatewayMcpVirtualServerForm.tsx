import { zodResolver } from "@hookform/resolvers/zod";
import { useId, useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod/v4";

import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Button } from "@/src/components/design-system/Button/Button";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { DisabledActionTooltip } from "@/src/components/design-system/DisabledActionTooltip/DisabledActionTooltip";
import { Form } from "@/src/components/design-system/Form/Form";
import { Stepper } from "@/src/components/design-system/Stepper/Stepper";
import { Textarea } from "@/src/components/design-system/fields/Textarea/Textarea";
import {
  GatewayMcpVirtualSourcesTable,
  type GatewayMcpVirtualSourceTableRow,
} from "@/src/features/ai-gateway/components/GatewayMcpVirtualSourcesTable/GatewayMcpVirtualSourcesTable";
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
import {
  ConnectedGatewayMcpVirtualServerToolPickerDialog,
  type ToolPickerDialogState,
} from "./components/GatewayMcpVirtualServerToolPickerDialog/ConnectedGatewayMcpVirtualServerToolPickerDialog";
import { getVirtualServerSourceAuthState } from "./fns/getVirtualServerSourceAuthState";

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
  const [toolCounts, setToolCounts] = useState<Record<string, number>>({});

  const form = useForm<GatewayMcpVirtualServerFormDraft>({
    resolver: zodResolver(schema),
    defaultValues: initialValues,
    mode: "onChange",
  });

  const watchedName = form.watch("name");
  const watchedSources = form.watch("sources");
  const selectableById = new Map(selectableServers.map((s) => [s.id, s]));
  const addedIds = new Set(watchedSources.map((s) => s.serverId));
  const availableServers = selectableServers.filter((s) => !addedIds.has(s.id));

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

  const updateSources = (
    updater: (
      current: GatewayMcpVirtualServerFormDraft["sources"],
    ) => GatewayMcpVirtualServerFormDraft["sources"],
  ) =>
    form.setValue("sources", updater(form.getValues("sources")), {
      shouldDirty: true,
      shouldValidate: true,
    });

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

  const tableRows: GatewayMcpVirtualSourceTableRow[] = watchedSources.map(
    (source) => {
      const liveServer = selectableById.get(source.serverId);
      return {
        serverId: source.serverId,
        serverName: liveServer?.name ?? source.serverName,
        tools: source.tools,
        totalToolCount:
          toolCounts[source.serverId] ?? liveServer?.cachedToolCount ?? null,
        authState: liveServer
          ? getVirtualServerSourceAuthState(liveServer)
          : "ready",
      };
    },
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
    <DialogController<ToolPickerDialogState>
      renderDialog={({ state, closeDialog }) => {
        const existingTools =
          watchedSources.find((s) => s.serverId === state.server.id)?.tools ??
          [];
        return (
          <ConnectedGatewayMcpVirtualServerToolPickerDialog
            organizationId={organizationId}
            state={state}
            initialSelectedTools={existingTools}
            onConfirm={(server, tools) => {
              updateSources((current) => {
                if (current.some((s) => s.serverId === server.id)) {
                  return current.map((s) =>
                    s.serverId === server.id ? { ...s, tools } : s,
                  );
                }
                return [
                  ...current,
                  { serverId: server.id, serverName: server.name, tools },
                ];
              });
              closeDialog();
            }}
            onToolsCountLoaded={(serverId, count) =>
              setToolCounts((prev) =>
                prev[serverId] === count
                  ? prev
                  : { ...prev, [serverId]: count },
              )
            }
            onClose={closeDialog}
          />
        );
      }}
    >
      {({ openDialog }) => (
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
                      <GatewayMcpVirtualSourcesTable
                        tableName="gateway-mcp-virtual-create-sources"
                        sources={tableRows}
                        availableServers={availableServers}
                        totalSelectableCount={selectableServers.length}
                        isLoadingServers={isLoadingSelectableServers}
                        canEdit={!readOnly}
                        onSelectServerToAdd={(server) =>
                          openDialog({ mode: "add", server })
                        }
                        onEditTools={(serverId) => {
                          const target = selectableById.get(serverId);
                          if (target) {
                            openDialog({ mode: "edit", server: target });
                          }
                        }}
                        onRemoveServer={(serverId) =>
                          updateSources((current) =>
                            current.filter((s) => s.serverId !== serverId),
                          )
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
      )}
    </DialogController>
  );
}
