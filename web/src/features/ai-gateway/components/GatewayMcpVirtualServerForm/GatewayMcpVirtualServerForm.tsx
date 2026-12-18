import { useId, useMemo, useState } from "react";
import { Plus, Trash2 } from "@langfuse/icons";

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
  GATEWAY_MCP_VIRTUAL_INSTRUCTIONS_MAX_LENGTH,
  GATEWAY_MCP_VIRTUAL_MAX_SOURCES,
} from "@/src/features/ai-gateway/constants/gatewayMcpServers";
import { GATEWAY_MCP_DETAIL_TABS } from "@/src/features/ai-gateway/constants/gatewayMcpTabs";
import { buildGatewayMcpEndpointUrl } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayMcpEndpointUrl";
import { buildGatewayMcpServerPath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayMcpServerPath";
import { getGatewayMcpServerNameError } from "@/src/features/ai-gateway/fns/getGatewayMcpServerNameError";
import { useGatewayMcpOAuthStart } from "@/src/features/ai-gateway/hooks/useGatewayMcpOAuthStart";
import type {
  GatewayMcpSelectableSourceRow,
  GatewayMcpVirtualServerSourceInput,
} from "@/src/features/ai-gateway/types/gatewayMcpServer";
import { GatewayMcpVirtualServerSourceCard } from "./components/GatewayMcpVirtualServerSourceCard/GatewayMcpVirtualServerSourceCard";
import {
  ConnectedGatewayMcpVirtualServerToolPickerDialog,
  type ToolPickerDialogState,
} from "./components/GatewayMcpVirtualServerToolPickerDialog/ConnectedGatewayMcpVirtualServerToolPickerDialog";
import { getVirtualServerSourceAuthState } from "./fns/getVirtualServerSourceAuthState";

export type GatewayMcpVirtualServerFormDraft = {
  name: string;
  instructions: string;
  sources: Array<{
    serverId: string;
    serverName: string;
    tools: string[];
  }>;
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
  /** Session-storage key for preserving unsaved form edits across an OAuth redirect. */
  draftStorageKey?: string;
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

  const [initialDraft] = useState<GatewayMcpVirtualServerFormDraft>(
    () => readStoredDraft(draftStorageKey) ?? initialValues,
  );
  const [name, setName] = useState(initialDraft.name);
  const [nameTouched, setNameTouched] = useState(false);
  const [instructions, setInstructions] = useState(initialDraft.instructions);
  const [sources, setSources] = useState(initialDraft.sources);
  const [toolCountOverrides, setToolCountOverrides] = useState<
    Record<string, number>
  >({});

  const selectableById = useMemo(
    () => new Map(selectableServers.map((server) => [server.id, server])),
    [selectableServers],
  );

  const addedServerIds = useMemo(
    () => new Set(sources.map((source) => source.serverId)),
    [sources],
  );

  const availableServers = useMemo(
    () => selectableServers.filter((server) => !addedServerIds.has(server.id)),
    [selectableServers, addedServerIds],
  );

  const selectedToolsByServerId = useMemo(
    () => new Map(sources.map((source) => [source.serverId, source.tools])),
    [sources],
  );

  const trimmedName = name.trim();
  const nameError =
    mode === "create" ? getGatewayMcpServerNameError(trimmedName) : null;
  const instructionsError =
    instructions.trim().length > GATEWAY_MCP_VIRTUAL_INSTRUCTIONS_MAX_LENGTH
      ? `Instructions can be at most ${GATEWAY_MCP_VIRTUAL_INSTRUCTIONS_MAX_LENGTH} characters.`
      : null;

  const isDirty = useMemo(
    () => !areDraftsEqual({ name, instructions, sources }, initialValues),
    [name, instructions, sources, initialValues],
  );

  const endpointUrl = buildGatewayMcpEndpointUrl(
    gatewayBaseUrl,
    trimmedName || "<name>",
  );

  const submitDisabledReason = getSubmitDisabledReason({
    mode,
    isDirty,
    sources,
    nameError,
    instructionsError,
  });

  const canAddMoreServers =
    !readOnly &&
    sources.length < GATEWAY_MCP_VIRTUAL_MAX_SOURCES &&
    (isLoadingSelectableServers || availableServers.length > 0);

  const addServerDisabledReason = getAddServerDisabledReason({
    isLoadingSelectableServers,
    selectableCount: selectableServers.length,
    availableCount: availableServers.length,
    sourceCount: sources.length,
  });

  const currentDraft: GatewayMcpVirtualServerFormDraft = {
    name,
    instructions,
    sources,
  };

  const oauthError =
    Object.values(oauth.errorByServerId).find(
      (message): message is string => message !== null,
    ) ?? null;
  const combinedErrorMessage = errorMessage ?? oauthError;

  const handleSaveDraftForOAuth = () => {
    writeStoredDraft(draftStorageKey, currentDraft);
  };

  const handleAddServer = (server: GatewayMcpSelectableSourceRow) => {
    setSources((current) => {
      if (current.some((entry) => entry.serverId === server.id)) {
        return current;
      }
      return [
        ...current,
        { serverId: server.id, serverName: server.name, tools: [] },
      ];
    });
  };

  const handleRemoveServer = (serverId: string) => {
    setSources((current) =>
      current.filter((entry) => entry.serverId !== serverId),
    );
  };

  const handleSetToolsForServer = (serverId: string, tools: string[]) => {
    setSources((current) =>
      current.map((entry) =>
        entry.serverId === serverId ? { ...entry, tools } : entry,
      ),
    );
  };

  const handleToolsCountLoaded = (serverId: string, count: number) => {
    setToolCountOverrides((current) =>
      current[serverId] === count ? current : { ...current, [serverId]: count },
    );
  };

  const handleDiscard = () => {
    clearStoredDraft(draftStorageKey);
    setName(initialValues.name);
    setInstructions(initialValues.instructions);
    setSources(initialValues.sources);
    setNameTouched(false);
  };

  const handleFormSubmit = (event: React.SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    setNameTouched(true);
    if (submitDisabledReason || isSubmitting) return;
    clearStoredDraft(draftStorageKey);
    const trimmedInstructions = instructions.trim();
    onSubmit({
      name: trimmedName,
      instructions: trimmedInstructions.length > 0 ? trimmedInstructions : null,
      sources: sources.map((source) => ({
        serverId: source.serverId,
        tools: source.tools,
      })),
    });
  };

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
          onBeforeOAuthRedirect={handleSaveDraftForOAuth}
          onAddServer={handleAddServer}
          onSetToolsForServer={handleSetToolsForServer}
          onToolsCountLoaded={handleToolsCountLoaded}
          onClose={closeDialog}
        />
      )}
    >
      {({ openDialog }) => (
        <form
          id={formId}
          onSubmit={handleFormSubmit}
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
                  {sources.length === 0 ? (
                    <div className="text-muted-foreground rounded-lg border border-dashed px-4 py-8 text-center text-sm">
                      No servers yet. Add one to pick its tools.
                    </div>
                  ) : (
                    <div className="flex flex-col gap-2.5">
                      {sources.map((source) => {
                        const liveServer = selectableById.get(source.serverId);
                        const authState = liveServer
                          ? getVirtualServerSourceAuthState(liveServer)
                          : "ready";
                        const totalToolCount =
                          toolCountOverrides[source.serverId] ??
                          liveServer?.cachedToolCount ??
                          null;

                        const handleChooseTools = () => {
                          openDialog({
                            step: "choose-tools",
                            serverId: source.serverId,
                            canGoBack: false,
                          });
                        };

                        const handleAuthenticate = () => {
                          if (authState === "needs_user_oauth") {
                            oauth
                              .startOAuth({
                                serverId: source.serverId,
                                returnPath: oauthReturnPath,
                                onBeforeRedirect: handleSaveDraftForOAuth,
                              })
                              .catch(() => {});
                            return;
                          }
                          openDialog({
                            step: "choose-tools",
                            serverId: source.serverId,
                            canGoBack: false,
                          });
                        };

                        return (
                          <GatewayMcpVirtualServerSourceCard
                            key={source.serverId}
                            serverName={liveServer?.name ?? source.serverName}
                            selectedTools={source.tools}
                            totalToolCount={totalToolCount}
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
                            onChooseTools={handleChooseTools}
                            onAuthenticate={handleAuthenticate}
                            onRemove={() => handleRemoveServer(source.serverId)}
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
                    <div className="flex flex-col gap-1.5">
                      <div className="max-w-sm">
                        <Input
                          id={nameInputId}
                          value={name}
                          placeholder="e.g. support-tools"
                          maxLength={GATEWAY_MCP_SERVER_NAME_MAX_LENGTH}
                          disabled={readOnly || mode === "edit"}
                          error={Boolean(nameTouched && nameError)}
                          noCapture
                          onChange={(event) => setName(event.target.value)}
                          onBlur={() => setNameTouched(true)}
                        />
                      </div>
                      {nameTouched && nameError ? (
                        <FormError message={nameError} />
                      ) : null}
                      <p className="text-muted-foreground text-xs">
                        Endpoint{" "}
                        <code className="ph-no-capture font-mono">
                          {endpointUrl}
                        </code>
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 items-start gap-2 sm:grid-cols-[160px_1fr] sm:gap-4">
                    <span className="text-foreground pt-1.5 text-sm font-bold">
                      Instructions
                    </span>
                    <div className="flex flex-col gap-1.5">
                      <Textarea
                        aria-label="Instructions"
                        value={instructions}
                        placeholder="Optional. e.g. Use these tools to triage support tickets. Never change issue state."
                        disabled={readOnly}
                        onChange={(event) =>
                          setInstructions(event.target.value)
                        }
                      />
                      {instructionsError ? (
                        <FormError message={instructionsError} />
                      ) : null}
                      <p className="text-muted-foreground text-xs">
                        Sent to clients as the server&apos;s{" "}
                        <code className="font-mono">instructions</code> when
                        they connect.
                      </p>
                    </div>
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
                  onClick={handleDiscard}
                />
              ) : null}

              {submitDisabledReason && !isSubmitting ? (
                <DisabledActionTooltip label={submitDisabledReason}>
                  <Button
                    type="submit"
                    form={formId}
                    text={
                      mode === "create"
                        ? "Create virtual server"
                        : "Save changes"
                    }
                    disabled
                  />
                </DisabledActionTooltip>
              ) : (
                <Button
                  type="submit"
                  form={formId}
                  text={
                    mode === "create" ? "Create virtual server" : "Save changes"
                  }
                  loading={isSubmitting}
                  disabled={Boolean(submitDisabledReason)}
                />
              )}
            </div>
          ) : null}
        </form>
      )}
    </DialogController>
  );
}

function readStoredDraft(
  storageKey?: string,
): GatewayMcpVirtualServerFormDraft | null {
  if (!storageKey || typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(storageKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as GatewayMcpVirtualServerFormDraft;
    if (
      typeof parsed?.name === "string" &&
      typeof parsed?.instructions === "string" &&
      Array.isArray(parsed?.sources)
    ) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function writeStoredDraft(
  storageKey: string | undefined,
  draft: GatewayMcpVirtualServerFormDraft,
): void {
  if (!storageKey || typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(storageKey, JSON.stringify(draft));
  } catch {
    // Session storage is best-effort for surviving OAuth redirects.
  }
}

function clearStoredDraft(storageKey?: string): void {
  if (!storageKey || typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(storageKey);
  } catch {
    // Ignore storage cleanup errors.
  }
}

function getSubmitDisabledReason({
  mode,
  isDirty,
  sources,
  nameError,
  instructionsError,
}: {
  mode: "create" | "edit";
  isDirty: boolean;
  sources: GatewayMcpVirtualServerFormDraft["sources"];
  nameError: string | null;
  instructionsError: string | null;
}): string | null {
  if (mode === "edit" && !isDirty) {
    return "No unsaved changes.";
  }
  if (sources.length === 0) {
    return "Add at least one MCP server.";
  }
  const emptySource = sources.find((source) => source.tools.length === 0);
  if (emptySource) {
    return `Select at least one tool from ${emptySource.serverName}.`;
  }
  if (nameError) return nameError;
  if (instructionsError) return instructionsError;
  return null;
}

function getAddServerDisabledReason({
  isLoadingSelectableServers,
  selectableCount,
  availableCount,
  sourceCount,
}: {
  isLoadingSelectableServers: boolean;
  selectableCount: number;
  availableCount: number;
  sourceCount: number;
}): string {
  if (sourceCount >= GATEWAY_MCP_VIRTUAL_MAX_SOURCES) {
    return `Virtual servers can include at most ${GATEWAY_MCP_VIRTUAL_MAX_SOURCES} MCP servers.`;
  }
  if (!isLoadingSelectableServers && selectableCount === 0) {
    return "Add a remote MCP server first before creating a virtual server.";
  }
  if (!isLoadingSelectableServers && availableCount === 0) {
    return "All configured MCP servers have already been added.";
  }
  return "Loading servers…";
}

function areDraftsEqual(
  left: GatewayMcpVirtualServerFormDraft,
  right: GatewayMcpVirtualServerFormDraft,
): boolean {
  if (left.name !== right.name) return false;
  if (left.instructions !== right.instructions) return false;
  if (left.sources.length !== right.sources.length) return false;
  return left.sources.every((source, index) => {
    const other = right.sources[index];
    if (!other || source.serverId !== other.serverId) return false;
    if (source.tools.length !== other.tools.length) return false;
    return source.tools.every(
      (tool, toolIndex) => tool === other.tools[toolIndex],
    );
  });
}
