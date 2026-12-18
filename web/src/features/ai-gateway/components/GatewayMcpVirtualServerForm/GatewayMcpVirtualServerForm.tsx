import { zodResolver } from "@hookform/resolvers/zod";
import { useEffect, useId, useMemo, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { Plus, Trash2 } from "@langfuse/icons";
import { z } from "zod/v4";

import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Button } from "@/src/components/design-system/Button/Button";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { DisabledActionTooltip } from "@/src/components/design-system/DisabledActionTooltip/DisabledActionTooltip";
import { FormError } from "@/src/components/design-system/FormError/FormError";
import { Stepper } from "@/src/components/design-system/Stepper/Stepper";
import { Input } from "@/src/components/design-system/fields/Input/Input";
import { Textarea } from "@/src/components/design-system/fields/Textarea/Textarea";
import {
  GATEWAY_MCP_SERVER_NAME_MAX_LENGTH,
  GATEWAY_MCP_VIRTUAL_MAX_SOURCES,
} from "@/src/features/ai-gateway/constants/gatewayMcpServers";
import { GATEWAY_MCP_DETAIL_TABS } from "@/src/features/ai-gateway/constants/gatewayMcpTabs";
import { buildGatewayMcpEndpointUrl } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayMcpEndpointUrl";
import { buildGatewayMcpServerPath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayMcpServerPath";
import { useGatewayMcpOAuthStart } from "@/src/features/ai-gateway/hooks/useGatewayMcpOAuthStart";
import {
  type GatewayMcpSelectableSourceRow,
  GatewayMcpServerNameSchema,
  GatewayMcpVirtualInstructionsSchema,
  type GatewayMcpVirtualServerSourceInput,
} from "@/src/features/ai-gateway/types/gatewayMcpServer";
import { GatewayMcpVirtualServerSourceCard } from "./components/GatewayMcpVirtualServerSourceCard/GatewayMcpVirtualServerSourceCard";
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
  return z.object({
    name:
      mode === "create" ? GatewayMcpServerNameSchema : z.string().trim().min(1),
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
  selectableServers: readonly GatewayMcpSelectableSourceRow[];
  isLoadingSelectableServers: boolean;
  oauthReturnPath: string;
  draftStorageKey?: string;
  restoreDraftFromOAuth?: boolean;
  readOnly?: boolean;
  isSubmitting: boolean;
  errorMessage: string | null;
  savedNotice?: boolean;
  cancelHref?: string;
  onSubmit: (values: GatewayMcpVirtualServerFormSubmitValues) => void;
  onRequestDelete?: () => void;
};

export function GatewayMcpVirtualServerForm({
  mode,
  organizationId,
  gatewayBaseUrl,
  initialValues,
  selectableServers,
  isLoadingSelectableServers,
  oauthReturnPath,
  draftStorageKey,
  restoreDraftFromOAuth = false,
  readOnly = false,
  isSubmitting,
  errorMessage,
  savedNotice = false,
  cancelHref,
  onSubmit,
  onRequestDelete,
}: GatewayMcpVirtualServerFormProps) {
  const formId = useId();
  const nameInputId = useId();
  const oauth = useGatewayMcpOAuthStart(organizationId);
  const schema = useMemo(() => createFormSchema(mode), [mode]);

  const [restoredDraft, setRestoredDraft] =
    useState<GatewayMcpVirtualServerFormDraft | null>(() =>
      restoreDraftFromOAuth ? readDraft(draftStorageKey) : null,
    );
  const [toolCounts, setToolCounts] = useState<Record<string, number>>({});

  useEffect(() => {
    clearDraft(draftStorageKey);
  }, [draftStorageKey]);

  const form = useForm<GatewayMcpVirtualServerFormDraft>({
    resolver: zodResolver(schema),
    defaultValues: initialValues,
    values: restoredDraft ?? undefined,
    resetOptions: { keepDirtyValues: true },
    mode: "onChange",
  });

  const watchedName = form.watch("name");
  const watchedSources = form.watch("sources");
  const selectableById = new Map(selectableServers.map((s) => [s.id, s]));
  const addedIds = new Set(watchedSources.map((s) => s.serverId));
  const availableServers = selectableServers.filter((s) => !addedIds.has(s.id));
  const selectedToolsByServerId = new Map(
    watchedSources.map((s) => [s.serverId, s.tools]),
  );

  const isDirty = form.formState.isDirty || restoredDraft !== null;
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

  const canAddMoreServers =
    !readOnly &&
    watchedSources.length < GATEWAY_MCP_VIRTUAL_MAX_SOURCES &&
    (isLoadingSelectableServers || availableServers.length > 0);
  const addServerDisabledReason = getAddServerDisabledReason(
    isLoadingSelectableServers,
    selectableServers.length,
    availableServers.length,
    watchedSources.length,
  );

  const combinedErrorMessage =
    errorMessage ??
    Object.values(oauth.errorByServerId).find((m): m is string => m !== null) ??
    null;

  const updateSources = (
    updater: (
      current: GatewayMcpVirtualServerFormDraft["sources"],
    ) => GatewayMcpVirtualServerFormDraft["sources"],
  ) =>
    form.setValue("sources", updater(form.getValues("sources")), {
      shouldDirty: true,
      shouldValidate: true,
    });

  const saveDraftForOAuth = () => writeDraft(draftStorageKey, form.getValues());

  const handleSubmit = form.handleSubmit((values) => {
    clearDraft(draftStorageKey);
    setRestoredDraft(null);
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

  const submitLabel =
    mode === "create" ? "Create virtual server" : "Save changes";
  const submitButton = (
    <Button
      type="submit"
      form={formId}
      text={submitLabel}
      loading={isSubmitting}
      disabled={Boolean(submitDisabledReason)}
    />
  );

  return (
    <DialogController<ToolPickerDialogState>
      renderDialog={({ state, closeDialog }) => (
        <ConnectedGatewayMcpVirtualServerToolPickerDialog
          organizationId={organizationId}
          initialState={state}
          availableServers={availableServers}
          allServersById={selectableById}
          isLoadingServers={isLoadingSelectableServers}
          selectedToolsByServerId={selectedToolsByServerId}
          oauthReturnPath={oauthReturnPath}
          onBeforeOAuthRedirect={saveDraftForOAuth}
          onAddServer={(server) =>
            updateSources((current) =>
              current.some((s) => s.serverId === server.id)
                ? current
                : [
                    ...current,
                    { serverId: server.id, serverName: server.name, tools: [] },
                  ],
            )
          }
          onSetToolsForServer={(serverId, tools) =>
            updateSources((current) =>
              current.map((s) =>
                s.serverId === serverId ? { ...s, tools } : s,
              ),
            )
          }
          onToolsCountLoaded={(serverId, count) =>
            setToolCounts((prev) =>
              prev[serverId] === count ? prev : { ...prev, [serverId]: count },
            )
          }
          onClose={closeDialog}
        />
      )}
    >
      {({ openDialog }) => (
        <form
          id={formId}
          onSubmit={handleSubmit}
          className="flex min-h-0 flex-1 flex-col"
        >
          <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
            <div className="flex max-w-3xl flex-col gap-6">
              {combinedErrorMessage ? (
                <Banner
                  variant="error"
                  title={
                    mode === "create"
                      ? "Could not create virtual server"
                      : "Could not save changes"
                  }
                >
                  {combinedErrorMessage}
                </Banner>
              ) : null}

              <Stepper
                number={1}
                title="Servers and tools"
                description="Add the servers to include, then choose which of their tools clients see."
                variant="filled"
                size="md"
                isCollapsible={false}
              >
                <div className="flex flex-col gap-3 pt-1">
                  {watchedSources.length === 0 ? (
                    <div className="text-muted-foreground rounded-lg border border-dashed px-4 py-8 text-center text-sm">
                      No servers yet. Add one to pick its tools.
                    </div>
                  ) : (
                    <div className="flex flex-col gap-2.5">
                      {watchedSources.map((source) => {
                        const liveServer = selectableById.get(source.serverId);
                        const authState = liveServer
                          ? getVirtualServerSourceAuthState(liveServer)
                          : "ready";
                        const openChooseTools = () =>
                          openDialog({
                            step: "choose-tools",
                            serverId: source.serverId,
                            canGoBack: false,
                          });

                        return (
                          <GatewayMcpVirtualServerSourceCard
                            key={source.serverId}
                            serverName={liveServer?.name ?? source.serverName}
                            selectedTools={source.tools}
                            totalToolCount={
                              toolCounts[source.serverId] ??
                              liveServer?.cachedToolCount ??
                              null
                            }
                            authState={authState}
                            settingsHref={buildGatewayMcpServerPath(
                              organizationId,
                              source.serverId,
                              { tab: GATEWAY_MCP_DETAIL_TABS.settings },
                            )}
                            readOnly={readOnly}
                            isAuthorizing={
                              oauth.authorizingServerId === source.serverId
                            }
                            onChooseTools={openChooseTools}
                            onAuthenticate={() => {
                              if (authState === "needs_user_oauth") {
                                oauth
                                  .startOAuth({
                                    serverId: source.serverId,
                                    returnPath: oauthReturnPath,
                                    onBeforeRedirect: saveDraftForOAuth,
                                  })
                                  .catch(() => {});
                              } else {
                                openChooseTools();
                              }
                            }}
                            onRemove={() =>
                              updateSources((current) =>
                                current.filter(
                                  (s) => s.serverId !== source.serverId,
                                ),
                              )
                            }
                          />
                        );
                      })}
                    </div>
                  )}

                  {!readOnly ? (
                    <div className="flex items-center">
                      {canAddMoreServers ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          icon={Plus}
                          text="Add server"
                          onClick={() => openDialog({ step: "add-server" })}
                        />
                      ) : (
                        <DisabledActionTooltip label={addServerDisabledReason}>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            icon={Plus}
                            text="Add server"
                            disabled
                          />
                        </DisabledActionTooltip>
                      )}
                    </div>
                  ) : null}
                </div>
              </Stepper>

              <Stepper
                number={2}
                title="Name it"
                variant="filled"
                size="md"
                isCollapsible={false}
              >
                <div className="flex flex-col gap-5 pt-2">
                  <div className="grid grid-cols-1 items-start gap-2 sm:grid-cols-[160px_1fr] sm:gap-4">
                    <label
                      htmlFor={nameInputId}
                      className="text-foreground pt-1.5 text-sm font-bold"
                    >
                      Name
                    </label>
                    <Controller
                      control={form.control}
                      name="name"
                      render={({ field, fieldState }) => (
                        <div className="flex flex-col gap-1.5">
                          <div className="max-w-sm">
                            <Input
                              id={nameInputId}
                              value={field.value}
                              placeholder="e.g. support-tools"
                              maxLength={GATEWAY_MCP_SERVER_NAME_MAX_LENGTH}
                              disabled={readOnly || mode === "edit"}
                              error={Boolean(
                                fieldState.isTouched && fieldState.error,
                              )}
                              noCapture
                              onChange={(e) => field.onChange(e.target.value)}
                              onBlur={field.onBlur}
                            />
                          </div>
                          {fieldState.isTouched && fieldState.error?.message ? (
                            <FormError message={fieldState.error.message} />
                          ) : null}
                          <p className="text-muted-foreground text-xs">
                            Endpoint{" "}
                            <code className="ph-no-capture font-mono">
                              {endpointUrl}
                            </code>
                          </p>
                        </div>
                      )}
                    />
                  </div>

                  <div className="grid grid-cols-1 items-start gap-2 sm:grid-cols-[160px_1fr] sm:gap-4">
                    <span className="text-foreground pt-1.5 text-sm font-bold">
                      Instructions
                    </span>
                    <Controller
                      control={form.control}
                      name="instructions"
                      render={({ field, fieldState }) => (
                        <div className="flex flex-col gap-1.5">
                          <Textarea
                            aria-label="Instructions"
                            value={field.value}
                            placeholder="Optional. e.g. Use these tools to triage support tickets. Never change issue state."
                            disabled={readOnly}
                            onChange={(e) => field.onChange(e.target.value)}
                          />
                          {fieldState.error?.message ? (
                            <FormError message={fieldState.error.message} />
                          ) : null}
                          <p className="text-muted-foreground text-xs">
                            Sent to clients as the server&apos;s{" "}
                            <code className="font-mono">instructions</code> when
                            they connect.
                          </p>
                        </div>
                      )}
                    />
                  </div>
                </div>
              </Stepper>
            </div>
          </div>

          {!readOnly ? (
            <div className="flex shrink-0 items-center justify-end gap-2 border-t px-6 py-3">
              {mode === "edit" && onRequestDelete ? (
                <div className="mr-auto">
                  <Button
                    type="button"
                    variant="ghost"
                    icon={Trash2}
                    text="Delete virtual server"
                    disabled={isSubmitting}
                    onClick={onRequestDelete}
                  />
                </div>
              ) : null}

              {mode === "edit" && savedNotice && !isDirty ? (
                <span className="text-muted-foreground text-xs">Saved</span>
              ) : null}

              {mode === "create" && cancelHref ? (
                <Button variant="ghost" text="Cancel" href={cancelHref} />
              ) : null}

              {mode === "edit" ? (
                <Button
                  type="button"
                  variant="outline"
                  text="Discard"
                  disabled={!isDirty || isSubmitting}
                  onClick={() => {
                    clearDraft(draftStorageKey);
                    setRestoredDraft(null);
                    form.reset(initialValues);
                  }}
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

function readDraft(key?: string): GatewayMcpVirtualServerFormDraft | null {
  if (!key || typeof window === "undefined") return null;
  try {
    const parsed = JSON.parse(
      window.sessionStorage.getItem(key) ?? "null",
    ) as GatewayMcpVirtualServerFormDraft | null;
    return typeof parsed?.name === "string" &&
      typeof parsed?.instructions === "string" &&
      Array.isArray(parsed?.sources)
      ? parsed
      : null;
  } catch {
    return null;
  }
}

function writeDraft(
  key: string | undefined,
  draft: GatewayMcpVirtualServerFormDraft,
) {
  if (!key || typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(key, JSON.stringify(draft));
  } catch {
    // Best-effort draft preservation across OAuth redirect.
  }
}

function clearDraft(key?: string) {
  if (!key || typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(key);
  } catch {
    // Ignore storage cleanup errors.
  }
}

function getAddServerDisabledReason(
  isLoading: boolean,
  selectableCount: number,
  availableCount: number,
  sourceCount: number,
): string {
  if (sourceCount >= GATEWAY_MCP_VIRTUAL_MAX_SOURCES) {
    return `Virtual servers can include at most ${GATEWAY_MCP_VIRTUAL_MAX_SOURCES} MCP servers.`;
  }
  if (!isLoading && selectableCount === 0) {
    return "Add a remote MCP server first before creating a virtual server.";
  }
  if (!isLoading && availableCount === 0) {
    return "All configured MCP servers have already been added.";
  }
  return "Loading servers…";
}
