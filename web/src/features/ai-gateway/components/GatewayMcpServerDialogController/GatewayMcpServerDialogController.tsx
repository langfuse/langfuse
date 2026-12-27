import { useId, useState, type ReactNode } from "react";
import { useRouter } from "next/router";

import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { env } from "@/src/env.mjs";
import { GatewayMcpServerFormDialog } from "@/src/features/ai-gateway/components/GatewayMcpServerDialogController/components/GatewayMcpServerFormDialog/GatewayMcpServerFormDialog";
import { GatewayMcpServerJsonImportDialog } from "@/src/features/ai-gateway/components/GatewayMcpServerDialogController/components/GatewayMcpServerJsonImportDialog/GatewayMcpServerJsonImportDialog";
import {
  GatewayMcpServerTemplateGallery,
  type GatewayMcpServerTemplateGalleryTab,
} from "@/src/features/ai-gateway/components/GatewayMcpServerDialogController/components/GatewayMcpServerTemplateGallery/GatewayMcpServerTemplateGallery";
import type { GatewayMcpServerTemplate } from "@/src/features/ai-gateway/constants/gatewayMcpServerTemplates";
import { GATEWAY_MCP_OAUTH_CALLBACK_PATH } from "@/src/features/ai-gateway/constants/gatewayMcpServers";
import { buildGatewayMcpServerPath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayMcpServerPath";
import { getGatewayBaseUrl } from "@/src/features/ai-gateway/fns/gatewayUrls/getGatewayBaseUrl";
import { parseGatewayMcpServerImportJson } from "@/src/features/ai-gateway/fns/parseGatewayMcpServerImportJson";
import { toGatewayMcpServerTemplateFormValues } from "@/src/features/ai-gateway/fns/toGatewayMcpServerTemplateFormValues";
import {
  buildDefaultGatewayMcpServerFormValues,
  type GatewayMcpServerFormValues,
  toGatewayMcpAuthInput,
  useGatewayMcpServerForm,
} from "@/src/features/ai-gateway/hooks/useGatewayMcpServerForm";
import { useInvalidateGatewayMcpServers } from "@/src/features/ai-gateway/hooks/useInvalidateGatewayMcpServers";
import {
  api,
  reportNonTrpcError,
  reportTrpcErrorWithoutToast,
} from "@/src/utils/api";

const DEFAULT_FORM_VALUES = buildDefaultGatewayMcpServerFormValues();

const CUSTOM_SERVER_DESCRIPTION =
  "Connect a remote Streamable HTTP MCP server through the AI Gateway.";

type DialogStep =
  | { kind: "gallery" }
  | { kind: "json-import" }
  | { kind: "custom" }
  | { kind: "template"; template: GatewayMcpServerTemplate }
  | { kind: "imported"; summary: string; setupNote?: string };

export type GatewayMcpServerDialogControllerProps = {
  organizationId: string;
  gatewayBaseUrl?: string;
  oauthCallbackUrl?: string;
  children: (control: {
    openDialog: () => void;
    openTemplateDialog: (template: GatewayMcpServerTemplate) => void;
  }) => ReactNode;
};

/** Manages the multi-step "Add MCP server" dialog (gallery -> optional JSON import -> form). */
export function GatewayMcpServerDialogController({
  organizationId,
  gatewayBaseUrl,
  oauthCallbackUrl,
  children,
}: GatewayMcpServerDialogControllerProps) {
  const router = useRouter();
  const invalidateMcpServers = useInvalidateGatewayMcpServers(organizationId);
  const createMutation = api.aiGateway.mcp.create.useMutation({
    onError: (error) =>
      reportTrpcErrorWithoutToast(error, "ai-gateway-mcp-servers"),
  });

  const resolvedGatewayBaseUrl =
    gatewayBaseUrl ??
    (typeof window !== "undefined"
      ? getGatewayBaseUrl(new URL(window.location.origin))
      : "https://gateway.cloud.langfuse.com/v1");
  const baseOriginWithPath =
    typeof window !== "undefined"
      ? `${window.location.origin}${(env.NEXT_PUBLIC_BASE_PATH ?? "").replace(/\/$/, "")}`
      : undefined;
  const resolvedOAuthCallbackUrl =
    oauthCallbackUrl ??
    (baseOriginWithPath
      ? `${baseOriginWithPath}${GATEWAY_MCP_OAUTH_CALLBACK_PATH}`
      : undefined);
  const resolvedLangfuseMcpUrl = baseOriginWithPath
    ? `${baseOriginWithPath}/api/public/mcp`
    : undefined;

  const clearMutationError = () => {
    if (createMutation.isError) createMutation.reset();
  };

  const resetMutationOnDismiss = () => {
    if (!createMutation.isPending && createMutation.status !== "idle") {
      createMutation.reset();
    }
  };

  return (
    <DialogController<GatewayMcpServerTemplate | null>
      onBeforeClose={() => !createMutation.isPending}
      onDismiss={resetMutationOnDismiss}
      renderDialog={({ state, closeDialog }) => {
        const handleSubmit = async (values: GatewayMcpServerFormValues) => {
          if (createMutation.isPending) return;
          try {
            const created = await createMutation.mutateAsync({
              orgId: organizationId,
              name: values.name.trim(),
              url: values.url.trim(),
              auth: toGatewayMcpAuthInput(values),
              disabledCapabilities: values.disabledCapabilities,
            });
            await invalidateMcpServers({ updatedServerId: created.id });
            closeDialog();
            createMutation.reset();
            await router.push(
              buildGatewayMcpServerPath(organizationId, created.id),
            );
          } catch (error) {
            reportNonTrpcError(error, "ai-gateway-mcp-servers");
          }
        };

        return (
          <McpServerDialogContent
            initialTemplate={state}
            gatewayBaseUrl={resolvedGatewayBaseUrl}
            oauthCallbackUrl={resolvedOAuthCallbackUrl}
            langfuseMcpUrl={resolvedLangfuseMcpUrl}
            isSubmitting={createMutation.isPending}
            errorMessage={
              createMutation.isError
                ? (createMutation.error?.message ?? "Try again.")
                : null
            }
            onClearError={clearMutationError}
            onSubmit={handleSubmit}
          />
        );
      }}
    >
      {({ openDialog }) => {
        const openGalleryDialog = () => openDialog(null);
        const openTemplateDialog = (template: GatewayMcpServerTemplate) =>
          openDialog(template);

        return children({
          openDialog: openGalleryDialog,
          openTemplateDialog,
        });
      }}
    </DialogController>
  );
}

type McpServerDialogContentProps = {
  initialTemplate: GatewayMcpServerTemplate | null;
  gatewayBaseUrl: string;
  oauthCallbackUrl?: string;
  langfuseMcpUrl?: string;
  isSubmitting: boolean;
  errorMessage: string | null;
  onClearError: () => void;
  onSubmit: (values: GatewayMcpServerFormValues) => void;
};

function McpServerDialogContent({
  initialTemplate,
  gatewayBaseUrl,
  oauthCallbackUrl,
  langfuseMcpUrl,
  isSubmitting,
  errorMessage,
  onClearError,
  onSubmit,
}: McpServerDialogContentProps) {
  const formId = useId();
  const [step, setStep] = useState<DialogStep>(() =>
    initialTemplate
      ? { kind: "template", template: initialTemplate }
      : { kind: "gallery" },
  );
  const [activeTab, setActiveTab] =
    useState<GatewayMcpServerTemplateGalleryTab>("all");
  const [search, setSearch] = useState("");
  const [importJson, setImportJson] = useState("");
  const [importError, setImportError] = useState<string | null>(null);
  const {
    form,
    endpointUrl,
    submitDisabledReason,
    requiresSharedApiKey,
    requiresOAuthClientSecret,
  } = useGatewayMcpServerForm({
    initialValues: initialTemplate
      ? toGatewayMcpServerTemplateFormValues(initialTemplate, {
          langfuseMcpUrl,
        })
      : DEFAULT_FORM_VALUES,
    gatewayBaseUrl,
  });

  const handleSelectTemplate = (template: GatewayMcpServerTemplate) => {
    if (isSubmitting) return;
    onClearError();
    form.reset(
      toGatewayMcpServerTemplateFormValues(template, { langfuseMcpUrl }),
    );
    setStep({ kind: "template", template });
  };

  const handleSelectCustom = () => {
    if (isSubmitting) return;
    onClearError();
    form.reset(toGatewayMcpServerTemplateFormValues(null));
    setStep({ kind: "custom" });
  };

  const handleSelectImportJson = () => {
    if (isSubmitting) return;
    setImportError(null);
    setStep({ kind: "json-import" });
  };

  const handleImportJsonChange = (nextValue: string) => {
    setImportJson(nextValue);
    if (importError !== null) setImportError(null);
  };

  const handleContinueImportJson = () => {
    if (isSubmitting) return;
    const result = parseGatewayMcpServerImportJson(importJson);
    if (!result.ok) {
      setImportError(result.error);
      return;
    }
    onClearError();
    setImportError(null);
    form.reset(result.values);
    setStep({
      kind: "imported",
      summary: result.summary,
      setupNote: result.setupNote,
    });
  };

  const handleBack = () => {
    if (isSubmitting) return;
    onClearError();
    setImportError(null);
    setStep(
      step.kind === "imported" ? { kind: "json-import" } : { kind: "gallery" },
    );
  };

  const dialogHeader = getDialogHeader(step);
  const backLabel =
    step.kind === "imported"
      ? "Back to JSON import"
      : "Back to MCP server templates";
  const backAction =
    step.kind !== "gallery" && !isSubmitting
      ? { onClick: handleBack, label: backLabel }
      : undefined;
  const dialogActions = getDialogActions({
    step,
    formId,
    isSubmitting,
    submitDisabledReason,
    canContinueImport: importJson.trim().length > 0,
    onContinueImport: handleContinueImportJson,
  });

  return (
    <Dialog
      title={dialogHeader.title}
      description={dialogHeader.description}
      size="xl"
      closeOnInteractionOutside={step.kind === "gallery"}
      noCapture={step.kind !== "gallery"}
      back={backAction}
      actions={dialogActions}
    >
      {step.kind === "gallery" ? (
        <GatewayMcpServerTemplateGallery
          activeTab={activeTab}
          onActiveTabChange={setActiveTab}
          search={search}
          onSearchChange={setSearch}
          onSelectTemplate={handleSelectTemplate}
          onSelectCustom={handleSelectCustom}
          onSelectImportJson={handleSelectImportJson}
        />
      ) : null}
      {step.kind === "json-import" ? (
        <GatewayMcpServerJsonImportDialog
          value={importJson}
          error={importError}
          onChange={handleImportJsonChange}
        />
      ) : null}
      {step.kind === "custom" ||
      step.kind === "template" ||
      step.kind === "imported" ? (
        <GatewayMcpServerFormDialog
          key={getFormMeta(step).key}
          formId={formId}
          form={form}
          endpointUrl={endpointUrl}
          oauthCallbackUrl={oauthCallbackUrl}
          requiresSharedApiKey={requiresSharedApiKey}
          requiresOAuthClientSecret={requiresOAuthClientSecret}
          description={getFormMeta(step).description}
          setupNote={getFormMeta(step).setupNote}
          docsUrl={getFormMeta(step).docsUrl}
          errorMessage={errorMessage}
          onSubmit={onSubmit}
        />
      ) : null}
    </Dialog>
  );
}

function getDialogHeader(step: DialogStep) {
  switch (step.kind) {
    case "gallery":
      return { title: "Add MCP server", description: undefined };
    case "json-import":
      return { title: "Import JSON", description: undefined };
    case "custom":
      return {
        title: "Custom MCP server",
        description: CUSTOM_SERVER_DESCRIPTION,
      };
    case "imported":
      return { title: "Imported server", description: undefined };
    case "template":
      return { title: step.template.name, description: undefined };
  }
}

function getDialogActions({
  step,
  formId,
  isSubmitting,
  submitDisabledReason,
  canContinueImport,
  onContinueImport,
}: {
  step: DialogStep;
  formId: string;
  isSubmitting: boolean;
  submitDisabledReason: string | undefined;
  canContinueImport: boolean;
  onContinueImport: () => void;
}) {
  switch (step.kind) {
    case "gallery":
      return undefined;
    case "json-import":
      return [
        {
          label: "Continue",
          type: "button" as const,
          disabled: !canContinueImport,
          onClick: onContinueImport,
        },
      ];
    case "custom":
    case "template":
    case "imported":
      return [
        {
          label: "Create server",
          type: "submit" as const,
          form: formId,
          loading: isSubmitting,
          disabled: Boolean(submitDisabledReason),
          disabledReason: submitDisabledReason,
        },
      ];
  }
}

function getFormMeta(
  step: Extract<DialogStep, { kind: "custom" | "template" | "imported" }>,
) {
  switch (step.kind) {
    case "custom":
      return {
        key: "custom",
        description: undefined,
        setupNote: undefined,
        docsUrl: undefined,
      };
    case "imported":
      return {
        key: "imported",
        description: step.summary,
        setupNote: step.setupNote,
        docsUrl: undefined,
      };
    case "template":
      return {
        key: step.template.id,
        description: step.template.description,
        setupNote: step.template.setupNote,
        docsUrl: step.template.docsUrl,
      };
  }
}
