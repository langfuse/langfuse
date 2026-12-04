/* eslint-disable no-nested-ternary, @typescript-eslint/no-deprecated -- Legacy UI usage retained during migration to design-system components. */
import { Banner } from "@/src/components/design-system/Banner/Banner";
import { useFieldArray, useForm } from "react-hook-form";
import { useRef, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  AZURE_TENANT_ID_PATTERN,
  type AzureEntraServicePrincipal,
  type BedrockApiKey,
  type BedrockAccessKeys,
  type BedrockConfig,
  type BedrockIamRole,
  type OpenAIConfig,
  type VertexAIConfig,
  LLMAdapter,
  BEDROCK_USE_DEFAULT_CREDENTIALS,
  getLlmBaseUrlFormatError,
  TYPESAFE_UPSTREAMS,
  VERTEXAI_USE_DEFAULT_CREDENTIALS,
  resolveTypeSafeUpstream,
  STORAGE_ROLE_ARN_INVALID_MESSAGE,
  STORAGE_ROLE_ARN_REGEX,
  type TypeSafeUpstream,
} from "@langfuse/shared";
import { ChevronDown, Lock, PlusIcon, TrashIcon } from "@langfuse/icons";
import { v4 as uuidv4 } from "uuid";
import { z } from "zod";
import { Button } from "@/src/components/ui/button";
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/src/components/ui/form";
import { Input } from "@/src/components/ui/input";
import { BaseUrlPicker } from "@/src/components/BaseUrlPicker/BaseUrlPicker";
import {
  OPENAI_DATA_RESIDENCY_HINT,
  openAiBaseUrlPresets,
} from "@/src/constants/openAiBaseUrlPresets";
import { Input as DesignSystemInput } from "@/src/components/design-system/fields/Input/Input";
import { PasswordInput } from "@/src/components/design-system/fields/PasswordInput/PasswordInput";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/src/components/ui/select";
import { Switch } from "@/src/components/design-system/Switch/Switch";
import { TypeSafeUpstreamCards } from "@/src/features/llm-api-key/components/TypeSafeUpstreamCards/TypeSafeUpstreamCards";
import { AnthropicModelFamilyCheckbox } from "@/src/features/llm-api-key/components/AnthropicModelFamilyCheckbox/AnthropicModelFamilyCheckbox";
import { BedrockRoleSetupInstructions } from "@/src/features/llm-api-key/components/BedrockRoleSetupInstructions/BedrockRoleSetupInstructions";
import { useBedrockIamRoleAuth } from "@/src/features/llm-api-key/useBedrockIamRoleAuth";
import { useHasEntitlement } from "@/src/features/entitlements/hooks";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import {
  api,
  reportTrpcErrorWithoutToast,
  type RouterOutputs,
} from "@/src/utils/api";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import type { useUiCustomization } from "@/src/ee/features/ui-customization/useUiCustomization";
import { DialogFooter, DialogBody } from "@/src/components/ui/dialog";
import { env } from "@/src/env.mjs";
import {
  getBaseURLFieldPlacement,
  getLlmConnectionSaveErrorTarget,
} from "@/src/features/public-api/fns/getLlmConnectionSaveErrorTarget";
import {
  AuthMethod,
  AzureAuthMethodSchema,
  type AzureAuthMethod,
  BedrockAuthMethodSchema,
  type BedrockAuthMethod,
} from "@/src/features/llm-api-key/types";

const isLangfuseCloud = Boolean(env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION);

const AZURE_ENTRA_ID_UNAVAILABLE_REASON =
  "Microsoft Entra ID auth is available on the Enterprise plan. Upgrade to use it.";

/**
 * UI-only sentinel value for the adapter dropdown. Selecting it does not set a
 * real adapter; instead it surfaces guidance that any OpenAI-compatible
 * provider can be added through one of the existing adapters.
 */
const OTHER_MODEL_OPTION = "other-model";

/**
 * Picker labels that differ from the stored adapter value. Naming the
 * `systemone` API tells users that third-party providers serving it can use
 * the TypeSafe adapter with a custom base URL.
 */
const ADAPTER_PICKER_LABELS: Partial<Record<LLMAdapter, string>> = {
  [LLMAdapter.TypeSafe]: "TypeSafe (System One)",
};

const isCustomModelsRequired = (adapter: LLMAdapter) =>
  adapter === LLMAdapter.Azure || adapter === LLMAdapter.Bedrock;

const hasText = (value?: string) => Boolean(value?.trim());

/**
 * Whether the selected auth method matches the existing one (i.e. credentials
 * can be preserved on update). DefaultCredentials is grouped with AccessKeys
 * because both use SigV4-based authentication via the AWS SDK.
 */
const isMatchingBedrockAuthMethod = (
  newAuthMethod: BedrockAuthMethod,
  existingAuthMethod?: BedrockAuthMethod | AzureAuthMethod,
): boolean =>
  (newAuthMethod === AuthMethod.ApiKey &&
    existingAuthMethod === AuthMethod.ApiKey) ||
  (newAuthMethod === AuthMethod.IamRole &&
    existingAuthMethod === AuthMethod.IamRole) ||
  (newAuthMethod === AuthMethod.AccessKeys &&
    (existingAuthMethod === AuthMethod.AccessKeys ||
      existingAuthMethod === AuthMethod.DefaultCredentials));

export type LlmApiKeyListItem =
  | RouterOutputs["llmApiKey"]["all"]["data"][number]
  | RouterOutputs["organizationLlmApiKey"]["all"]["data"][number];

const getInitialBedrockAuthMethod = (params: {
  mode: "create" | "update";
  existingAuthMethod?: BedrockAuthMethod | AzureAuthMethod;
}): BedrockAuthMethod => {
  if (params.mode === "update") {
    return params.existingAuthMethod === AuthMethod.ApiKey ||
      params.existingAuthMethod === AuthMethod.IamRole
      ? params.existingAuthMethod
      : AuthMethod.AccessKeys;
  }

  return AuthMethod.AccessKeys;
};

const createFormSchema = (params: {
  mode: "create" | "update";
  existingAuthMethod?: BedrockAuthMethod | AzureAuthMethod;
  existingBaseURL?: string | null;
}) =>
  z
    .object({
      secretKey: z.string().optional(),
      provider: z
        .string()
        .min(1, "Please add a provider name that identifies this connection.")
        .regex(
          /^[^:]+$/,
          "Provider name cannot contain colons. Use a format like 'OpenRouter_Mistral' instead.",
        ),
      adapter: z.enum(LLMAdapter),
      baseURL: z.string().superRefine((baseURL, ctx) => {
        // The server skips an unchanged base URL on update, so a URL saved
        // under older rules must not block other edits.
        if (baseURL === "" || baseURL === params.existingBaseURL) return;
        const message = getLlmBaseUrlFormatError(baseURL, isLangfuseCloud);
        if (message) ctx.addIssue({ code: "custom", message });
      }),
      typeSafeUpstream: z.enum(
        TYPESAFE_UPSTREAMS.map(
          (upstream): TypeSafeUpstream["id"] => upstream.id,
        ),
      ),
      withDefaultModels: z.boolean(),
      customModels: z.array(
        z.object({
          value: z.string().min(1),
          anthropicModelFamily: z.boolean(),
        }),
      ),
      awsAccessKeyId: z.string().optional(),
      awsSecretAccessKey: z.string().optional(),
      bedrockApiKey: z.string().optional(),
      bedrockRoleArn: z.string().optional(),
      authMethod: BedrockAuthMethodSchema,
      azureAuthMethod: AzureAuthMethodSchema,
      azureTenantId: z.string().optional(),
      azureClientId: z.string().optional(),
      azureClientSecret: z.string().optional(),
      awsRegion: z.string().optional(),
      vertexAILocation: z.string().optional(),
      openAIUseResponsesApi: z.boolean(),
      extraHeaders: z.array(
        z.object({
          key: z.string().min(1),
          value:
            params.mode === "create"
              ? z.string().min(1)
              : z.string().optional(),
        }),
      ),
    })
    .superRefine((data, ctx) => {
      if (data.adapter !== LLMAdapter.Bedrock) return;

      const hasRegion = hasText(data.awsRegion);
      const hasAccessKeyId = hasText(data.awsAccessKeyId);
      const hasSecretAccessKey = hasText(data.awsSecretAccessKey);
      const hasBedrockApiKey = hasText(data.bedrockApiKey);
      const hasAnyAccessKeys = hasAccessKeyId || hasSecretAccessKey;
      const { authMethod } = data;
      const isUpdatingCurrentAuthMethod =
        params.mode === "update" &&
        isMatchingBedrockAuthMethod(authMethod, params.existingAuthMethod);

      if (!hasRegion) {
        ctx.addIssue({
          code: "custom",
          message: "AWS region is required.",
          path: ["awsRegion"],
        });
      }

      if (authMethod === AuthMethod.AccessKeys) {
        if (isUpdatingCurrentAuthMethod && !hasAnyAccessKeys) {
          return;
        }

        if (!isLangfuseCloud && !hasAnyAccessKeys) {
          return;
        }

        if (!hasAccessKeyId) {
          ctx.addIssue({
            code: "custom",
            message: "AWS Access Key ID is required.",
            path: ["awsAccessKeyId"],
          });
        }

        if (!hasSecretAccessKey) {
          ctx.addIssue({
            code: "custom",
            message: "AWS Secret Access Key is required.",
            path: ["awsSecretAccessKey"],
          });
        }
        return;
      }

      if (authMethod === AuthMethod.IamRole) {
        const roleArn = data.bedrockRoleArn?.trim() ?? "";
        if (!roleArn) {
          ctx.addIssue({
            code: "custom",
            message: "Role ARN is required.",
            path: ["bedrockRoleArn"],
          });
        } else if (!STORAGE_ROLE_ARN_REGEX.test(roleArn)) {
          ctx.addIssue({
            code: "custom",
            message: STORAGE_ROLE_ARN_INVALID_MESSAGE,
            path: ["bedrockRoleArn"],
          });
        }
        return;
      }

      if (isUpdatingCurrentAuthMethod && !hasBedrockApiKey) {
        return;
      }

      if (!hasBedrockApiKey) {
        ctx.addIssue({
          code: "custom",
          message: "Bedrock API key is required.",
          path: ["bedrockApiKey"],
        });
      }
    })
    .superRefine((data, ctx) => {
      if (data.adapter !== LLMAdapter.Azure) return;

      const hasServicePrincipal =
        params.mode === "update" &&
        params.existingAuthMethod === AuthMethod.ServicePrincipal;

      if (data.azureAuthMethod === AuthMethod.ApiKey) {
        if (hasServicePrincipal && !hasText(data.secretKey)) {
          ctx.addIssue({
            code: "custom",
            message: "API key is required.",
            path: ["secretKey"],
          });
        }
        return;
      }

      const tenantId = data.azureTenantId?.trim() ?? "";
      const hasClientId = hasText(data.azureClientId);
      const hasClientSecret = Boolean(data.azureClientSecret);
      // The server only keeps stored credentials while the base URL is unchanged.
      if (
        hasServicePrincipal &&
        data.baseURL === params.existingBaseURL &&
        !tenantId &&
        !hasClientId &&
        !hasClientSecret
      ) {
        return;
      }

      if (!tenantId) {
        ctx.addIssue({
          code: "custom",
          message: "Tenant ID is required.",
          path: ["azureTenantId"],
        });
      } else if (!AZURE_TENANT_ID_PATTERN.test(tenantId)) {
        ctx.addIssue({
          code: "custom",
          message:
            "Tenant ID must be a directory (tenant) ID or a verified domain name.",
          path: ["azureTenantId"],
        });
      }
      if (!hasClientId) {
        ctx.addIssue({
          code: "custom",
          message: "Client ID is required.",
          path: ["azureClientId"],
        });
      }
      if (!hasClientSecret) {
        ctx.addIssue({
          code: "custom",
          message: "Client secret is required.",
          path: ["azureClientSecret"],
        });
      }
    })
    .refine(
      (data) => {
        if (isCustomModelsRequired(data.adapter)) {
          return data.customModels.length > 0;
        }
        return true;
      },
      {
        message: "At least one custom model is required for this adapter.",
        path: ["customModels"],
      },
    )
    // 2) For adapters that support defaults, require default models or at least one custom model
    .refine(
      (data) => {
        if (isCustomModelsRequired(data.adapter)) {
          return true;
        }
        return data.withDefaultModels || data.customModels.length > 0;
      },
      {
        message:
          "At least one custom model name is required when default models are disabled.",
        path: ["withDefaultModels"],
      },
    )
    // Vertex AI validation - service account key or ADC sentinel value required
    .refine(
      (data) => {
        if (data.adapter !== LLMAdapter.VertexAI) return true;

        // In update mode, credentials are optional (existing ones are preserved)
        if (params.mode === "update") return true;

        // secretKey is required (either JSON key or VERTEXAI_USE_DEFAULT_CREDENTIALS sentinel)
        return !!data.secretKey;
      },
      {
        message: isLangfuseCloud
          ? "GCP service account JSON key is required for Vertex AI"
          : "GCP service account JSON key or Application Default Credentials is required.",
        path: ["secretKey"],
      },
    )
    .refine(
      (data) =>
        data.adapter === LLMAdapter.Bedrock ||
        data.adapter === LLMAdapter.VertexAI ||
        (data.adapter === LLMAdapter.Azure &&
          data.azureAuthMethod === AuthMethod.ServicePrincipal) ||
        params.mode === "update" ||
        data.secretKey,
      {
        message: "Secret key is required.",
        path: ["secretKey"],
      },
    )
    .refine(
      (data) => {
        if (data.adapter !== LLMAdapter.Azure) return true;
        return data.baseURL && data.baseURL.trim() !== "";
      },
      {
        message: "API Base URL is required for Azure connections.",
        path: ["baseURL"],
      },
    )
    .refine(
      (data) =>
        data.adapter !== LLMAdapter.TypeSafe ||
        data.typeSafeUpstream !== "custom" ||
        data.baseURL.trim() !== "",
      {
        message: "A base URL is required for a custom upstream.",
        path: ["baseURL"],
      },
    );

export type LlmConnectionFormOwner =
  | { scope: "project"; projectId: string }
  | { scope: "organization"; organizationId: string };

// Save failures render beside the submit button; a local handler replaces the
// React Query default that would show the same error in a toast.
const suppressSaveErrorToast = () => undefined;

/**
 * Prefill for a new connection, e.g. from a link. Limited to fields that do
 * not decide where the API key is sent: a link must never set the base URL
 * or headers.
 */
export type NewLlmConnectionPrefill = {
  provider?: string;
  adapter?: LLMAdapter;
};

interface CreateLLMApiKeyFormProps {
  owner: LlmConnectionFormOwner;
  onSuccess: () => void;
  customization: ReturnType<typeof useUiCustomization>;
  mode?: "create" | "update";
  existingKey?: LlmApiKeyListItem;
  prefill?: NewLlmConnectionPrefill;
}

export function CreateLLMApiKeyForm({
  owner,
  onSuccess,
  customization,
  mode = "create",
  existingKey,
  prefill,
}: CreateLLMApiKeyFormProps) {
  const [showAdvancedSettings, setShowAdvancedSettings] = useState(false);
  // When the "Other model" option is selected we hide the form fields and show
  // guidance instead. This is purely UI state and never reaches the form value.
  const [showOtherModelInfo, setShowOtherModelInfo] = useState(false);
  const [adapterSelectOpen, setAdapterSelectOpen] = useState(false);
  // The server derives a Bedrock IAM role external ID from it, so the form can
  // show the ID before the connection exists.
  const [bedrockExternalIdNonce] = useState(() => uuidv4());
  const utils = api.useUtils();
  const capture = usePostHogClientCapture();

  const projectExistingKeys = api.llmApiKey.all.useQuery(
    {
      projectId: owner.scope === "project" ? owner.projectId : "",
      includeDecisionModels: true,
    },
    { enabled: owner.scope === "project" },
  );
  const organizationExistingKeys = api.organizationLlmApiKey.all.useQuery(
    {
      orgId: owner.scope === "organization" ? owner.organizationId : "",
      includeDecisionModels: true,
    },
    { enabled: owner.scope === "organization" },
  );
  const existingKeys =
    owner.scope === "project"
      ? projectExistingKeys.data?.data
      : organizationExistingKeys.data?.data;
  const adapterOptions = Object.values(LLMAdapter);

  const mutCreateLlmApiKey = api.llmApiKey.create.useMutation({
    onSuccess: () => utils.llmApiKey.invalidate(),
    onError: suppressSaveErrorToast,
  });

  const mutUpdateLlmApiKey = api.llmApiKey.update.useMutation({
    onSuccess: () => utils.llmApiKey.invalidate(),
    onError: suppressSaveErrorToast,
  });

  const mutTestLLMApiKey = api.llmApiKey.test.useMutation();
  const mutTestUpdateLLMApiKey = api.llmApiKey.testUpdate.useMutation();
  const mutCreateOrganizationLlmApiKey =
    api.organizationLlmApiKey.create.useMutation({
      onSuccess: async () => {
        await Promise.all([
          utils.organizationLlmApiKey.invalidate(),
          utils.llmApiKey.invalidate(),
        ]);
      },
      onError: suppressSaveErrorToast,
    });
  const mutUpdateOrganizationLlmApiKey =
    api.organizationLlmApiKey.update.useMutation({
      onSuccess: async () => {
        await Promise.all([
          utils.organizationLlmApiKey.invalidate(),
          utils.llmApiKey.invalidate(),
        ]);
      },
      onError: suppressSaveErrorToast,
    });
  const mutTestOrganizationLlmApiKey =
    api.organizationLlmApiKey.test.useMutation();
  const mutTestUpdateOrganizationLlmApiKey =
    api.organizationLlmApiKey.testUpdate.useMutation();

  const defaultAdapter: LLMAdapter =
    prefill?.adapter ??
    (customization?.defaultModelAdapter
      ? LLMAdapter[customization.defaultModelAdapter]
      : LLMAdapter.OpenAI);

  const getCustomizedBaseURL = (adapter: LLMAdapter) => {
    switch (adapter) {
      case LLMAdapter.OpenAI:
        return customization?.defaultBaseUrlOpenAI ?? "";
      case LLMAdapter.Azure:
        return customization?.defaultBaseUrlAzure ?? "";
      case LLMAdapter.Anthropic:
        return customization?.defaultBaseUrlAnthropic ?? "";
      default:
        return "";
    }
  };

  const formSchema = createFormSchema({
    mode,
    existingAuthMethod: existingKey?.authMethod,
    existingBaseURL: existingKey?.baseURL,
  });

  const existingCustomModelConfig =
    existingKey?.adapter === LLMAdapter.Bedrock
      ? (existingKey.config as BedrockConfig | null)?.customModelConfig
      : undefined;

  const form = useForm({
    resolver: zodResolver(formSchema),
    defaultValues:
      mode === "update" && existingKey
        ? {
            adapter: existingKey.adapter as LLMAdapter,
            provider: existingKey.provider,
            secretKey:
              existingKey.adapter === LLMAdapter.VertexAI &&
              existingKey.displaySecretKey === "Default GCP credentials (ADC)"
                ? VERTEXAI_USE_DEFAULT_CREDENTIALS
                : "",
            baseURL:
              existingKey.baseURL ??
              getCustomizedBaseURL(existingKey.adapter as LLMAdapter),
            typeSafeUpstream: resolveTypeSafeUpstream(existingKey.baseURL).id,
            withDefaultModels: existingKey.withDefaultModels,
            customModels: existingKey.customModels.map((value) => ({
              value,
              anthropicModelFamily:
                existingCustomModelConfig?.[value]?.modelFamily === "anthropic",
            })),
            extraHeaders:
              existingKey.extraHeaderKeys?.map((key) => ({ key, value: "" })) ??
              [],
            vertexAILocation:
              existingKey.adapter === LLMAdapter.VertexAI && existingKey.config
                ? ((existingKey.config as VertexAIConfig).location ?? "")
                : "",
            openAIUseResponsesApi:
              existingKey.adapter === LLMAdapter.OpenAI &&
              existingKey.config != null
                ? Boolean((existingKey.config as OpenAIConfig).useResponsesApi)
                : false,
            awsRegion:
              existingKey.adapter === LLMAdapter.Bedrock && existingKey.config
                ? ((existingKey.config as BedrockConfig).region ?? "")
                : "",
            awsAccessKeyId: "",
            awsSecretAccessKey: "",
            bedrockApiKey: "",
            bedrockRoleArn:
              existingKey.authMethod === AuthMethod.IamRole
                ? existingKey.displaySecretKey
                : "",
            authMethod: getInitialBedrockAuthMethod({
              mode,
              existingAuthMethod: existingKey.authMethod,
            }),
            azureAuthMethod:
              existingKey.authMethod === AuthMethod.ServicePrincipal
                ? AuthMethod.ServicePrincipal
                : AuthMethod.ApiKey,
            azureTenantId: "",
            azureClientId: "",
            azureClientSecret: "",
          }
        : {
            adapter: defaultAdapter,
            provider: prefill?.provider ?? "",
            secretKey: "",
            baseURL: getCustomizedBaseURL(defaultAdapter),
            typeSafeUpstream: TYPESAFE_UPSTREAMS[0].id,
            withDefaultModels: true,
            customModels: [],
            extraHeaders: [],
            vertexAILocation: "global",
            openAIUseResponsesApi: false,
            awsRegion: "",
            awsAccessKeyId: "",
            awsSecretAccessKey: "",
            bedrockApiKey: "",
            bedrockRoleArn: "",
            authMethod: getInitialBedrockAuthMethod({
              mode,
            }),
            azureAuthMethod: AuthMethod.ApiKey,
            azureTenantId: "",
            azureClientId: "",
            azureClientSecret: "",
          },
  });

  const currentAdapter = form.watch("adapter");
  const currentAuthMethod = form.watch("authMethod");
  const currentTypeSafeUpstreamId = form.watch("typeSafeUpstream");
  const currentTypeSafeUpstream =
    TYPESAFE_UPSTREAMS.find(
      (upstream) => upstream.id === currentTypeSafeUpstreamId,
    ) ?? TYPESAFE_UPSTREAMS[0];
  const customTypeSafeBaseURLDraft = useRef("");
  const isKeepingCurrentBedrockAuthMethod =
    mode === "update" &&
    currentAdapter === LLMAdapter.Bedrock &&
    isMatchingBedrockAuthMethod(currentAuthMethod, existingKey?.authMethod);
  const bedrockIamRoleAuth = useBedrockIamRoleAuth({
    owner,
    enabled: currentAdapter === LLMAdapter.Bedrock,
  });
  // A connection that already uses a role keeps it selectable, so a downgraded
  // organization can still edit it or switch to another method.
  const usesIamRole = existingKey?.authMethod === AuthMethod.IamRole;
  const isIamRoleDisabled = !bedrockIamRoleAuth.isAvailable && !usesIamRole;
  const iamRoleDisabledReason = isIamRoleDisabled
    ? bedrockIamRoleAuth.unavailableReason
    : null;
  const currentAzureAuthMethod = form.watch("azureAuthMethod");
  const hasAzureEntraIdEntitlement = useHasEntitlement("azure-entra-id-auth");
  // A connection that already uses a service principal keeps it selectable,
  // so a downgraded organization can still edit it or switch to an API key.
  const usesAzureServicePrincipal =
    existingKey?.authMethod === AuthMethod.ServicePrincipal;
  const azureEntraIdDisabledReason =
    !hasAzureEntraIdEntitlement && !usesAzureServicePrincipal
      ? AZURE_ENTRA_ID_UNAVAILABLE_REASON
      : null;
  const isUsingDefaultAwsCredentialsForCurrentAuthMethod =
    currentAuthMethod === AuthMethod.AccessKeys &&
    existingKey?.authMethod === AuthMethod.DefaultCredentials;

  const hasAdvancedSettings = (adapter: LLMAdapter) =>
    adapter === LLMAdapter.OpenAI ||
    adapter === LLMAdapter.Anthropic ||
    adapter === LLMAdapter.VertexAI ||
    adapter === LLMAdapter.GoogleAIStudio ||
    adapter === LLMAdapter.TypeSafe;
  const { fields, append, remove } = useFieldArray({
    control: form.control,
    name: "customModels",
  });

  const {
    fields: headerFields,
    append: appendHeader,
    remove: removeHeader,
  } = useFieldArray({
    control: form.control,
    name: "extraHeaders",
  });

  const renderCustomModelsField = () => (
    <FormField
      control={form.control}
      name="customModels"
      render={() => (
        <FormItem>
          <FormLabel>Custom models</FormLabel>
          <FormDescription>
            Custom model names accepted by given endpoint.
          </FormDescription>
          {currentAdapter === LLMAdapter.Azure && (
            <FormDescription className="text-dark-yellow">
              For Azure, the model name should be the same as the deployment
              name in Azure. For evals, choose a model with function calling
              capabilities.
            </FormDescription>
          )}

          {currentAdapter === LLMAdapter.Bedrock && (
            <FormDescription className="text-dark-yellow">
              {
                "For Bedrock, the model name is the Bedrock Inference Profile ID, e.g. 'eu.anthropic.claude-sonnet-4-6'"
              }
            </FormDescription>
          )}

          {fields.map((customModel, index) => (
            <span key={customModel.id} className="flex flex-row space-x-2">
              <Input
                {...form.register(`customModels.${index}.value`)}
                placeholder={`Custom model name ${index + 1}`}
              />
              {currentAdapter === LLMAdapter.Bedrock && (
                <FormField
                  control={form.control}
                  name={`customModels.${index}.anthropicModelFamily`}
                  render={({ field }) => (
                    <AnthropicModelFamilyCheckbox
                      checked={field.value}
                      onCheckedChange={field.onChange}
                    />
                  )}
                />
              )}
              <Button
                type="button"
                variant="ghost"
                onClick={() => remove(index)}
              >
                <TrashIcon size="base" color="default" />
              </Button>
            </span>
          ))}
          <Button
            type="button"
            variant="ghost"
            onClick={() => append({ value: "", anthropicModelFamily: false })}
            className="w-full"
          >
            <PlusIcon
              size="base"
              color="default"
              __rawClassName="mr-1.5 -ml-0.5"
              aria-hidden="true"
            />
            Add custom model name
          </Button>
        </FormItem>
      )}
    />
  );

  const renderExtraHeadersField = () => (
    <FormField
      control={form.control}
      name="extraHeaders"
      render={() => (
        <FormItem>
          <FormLabel>Extra Headers</FormLabel>
          <FormDescription>
            Optional additional HTTP headers to include with requests towards
            LLM provider. All header values stored encrypted{" "}
            {isLangfuseCloud ? "on our servers" : "in your database"}.
          </FormDescription>

          {headerFields.map((header, index) => (
            <div key={header.id} className="flex flex-row space-x-2">
              <Input
                {...form.register(`extraHeaders.${index}.key`)}
                placeholder="Header name"
              />
              <Input
                {...form.register(`extraHeaders.${index}.value`)}
                placeholder={
                  mode === "update" &&
                  existingKey?.extraHeaderKeys &&
                  existingKey.extraHeaderKeys[index]
                    ? "***"
                    : "Header value"
                }
              />
              <Button
                type="button"
                variant="ghost"
                onClick={() => removeHeader(index)}
              >
                <TrashIcon size="base" color="default" />
              </Button>
            </div>
          ))}

          <Button
            type="button"
            variant="ghost"
            onClick={() => appendHeader({ key: "", value: "" })}
            className="w-full"
          >
            <PlusIcon
              size="base"
              color="default"
              __rawClassName="mr-1.5 -ml-0.5"
              aria-hidden="true"
            />
            Add Header
          </Button>
        </FormItem>
      )}
    />
  );

  // Disable provider and adapter fields in update mode
  const isFieldDisabled = (fieldName: string) => {
    if (mode !== "update") return false;
    return ["provider", "adapter"].includes(fieldName);
  };

  const showSaveError = (message: string) => {
    const target = getLlmConnectionSaveErrorTarget({
      message,
      adapter: currentAdapter,
      typeSafeUpstreamId: currentTypeSafeUpstream.id,
    });
    if (target.field === "root") {
      form.setError("root", { type: "manual", message: target.message });
      return;
    }
    form.setError("baseURL", { type: "server", message: target.message });
    if (target.opensAdvancedSettings) setShowAdvancedSettings(true);
  };

  const handleInvalidSubmit = (errors: typeof form.formState.errors) => {
    const placement = getBaseURLFieldPlacement(
      currentAdapter,
      currentTypeSafeUpstream.id,
    );
    if (errors.baseURL && placement === "advanced") {
      setShowAdvancedSettings(true);
    }
  };

  async function onSubmit(values: z.infer<typeof formSchema>) {
    if (mode === "create") {
      if (existingKeys?.map((key) => key.provider).includes(values.provider)) {
        form.setError("provider", {
          type: "manual",
          message: "There already exists an API key for this provider.",
        });
        return;
      }
    }

    let secretKey = values.secretKey;
    let config: BedrockConfig | OpenAIConfig | VertexAIConfig | undefined;

    if (currentAdapter === LLMAdapter.Bedrock) {
      const shouldPreserveExistingBedrockCredentials =
        mode === "update" &&
        isMatchingBedrockAuthMethod(values.authMethod, existingKey?.authMethod);

      switch (values.authMethod) {
        case AuthMethod.ApiKey:
          secretKey =
            shouldPreserveExistingBedrockCredentials && !values.bedrockApiKey
              ? undefined
              : JSON.stringify({
                  apiKey: values.bedrockApiKey!,
                } satisfies BedrockApiKey);
          break;
        case AuthMethod.AccessKeys:
          if (!values.awsAccessKeyId && !values.awsSecretAccessKey) {
            secretKey = shouldPreserveExistingBedrockCredentials
              ? undefined
              : BEDROCK_USE_DEFAULT_CREDENTIALS;
          } else {
            secretKey = JSON.stringify({
              accessKeyId: values.awsAccessKeyId!,
              secretAccessKey: values.awsSecretAccessKey!,
            } satisfies BedrockAccessKeys);
          }
          break;
        case AuthMethod.IamRole: {
          const roleArn = values.bedrockRoleArn!.trim();
          // Resending an unchanged role would re-check the plan on every edit.
          secretKey =
            shouldPreserveExistingBedrockCredentials &&
            roleArn === existingKey?.displaySecretKey
              ? undefined
              : JSON.stringify({ roleArn } satisfies BedrockIamRole);
          break;
        }
      }

      const customModelConfig: NonNullable<BedrockConfig["customModelConfig"]> =
        Object.fromEntries(
          values.customModels
            .filter((model) => model.anthropicModelFamily && model.value.trim())
            .map((model) => [
              model.value.trim(),
              { modelFamily: "anthropic" as const },
            ]),
        );
      config = {
        region: values.awsRegion ?? "",
        ...(Object.keys(customModelConfig).length > 0
          ? { customModelConfig }
          : {}),
      };
    } else if (currentAdapter === LLMAdapter.VertexAI) {
      // Handle Vertex AI credentials
      // secretKey already contains either JSON key or VERTEXAI_USE_DEFAULT_CREDENTIALS sentinel
      if (mode === "update") {
        // In update mode, only update secretKey if a new one is provided
        if (values.secretKey) {
          secretKey = values.secretKey;
        } else {
          // Keep existing credentials by not setting secretKey
          secretKey = undefined;
        }
      }
      // In create mode, secretKey is already set from values.secretKey

      // Build config with location only (projectId removed for security - ADC auto-detects)
      const vertexAIConfig: VertexAIConfig = {};
      if (values.vertexAILocation?.trim()) {
        vertexAIConfig.location = values.vertexAILocation.trim();
      }
      // If config is empty, set to undefined
      config =
        Object.keys(vertexAIConfig).length > 0 ? vertexAIConfig : undefined;
    } else if (
      currentAdapter === LLMAdapter.Azure &&
      values.azureAuthMethod === AuthMethod.ServicePrincipal
    ) {
      const tenantId = values.azureTenantId?.trim() ?? "";
      const clientId = values.azureClientId?.trim() ?? "";
      const clientSecret = values.azureClientSecret ?? "";
      secretKey =
        usesAzureServicePrincipal && !tenantId && !clientId && !clientSecret
          ? undefined
          : JSON.stringify({
              tenantId,
              clientId,
              clientSecret,
            } satisfies AzureEntraServicePrincipal);
    } else if (currentAdapter === LLMAdapter.OpenAI) {
      config =
        values.openAIUseResponsesApi || mode === "update"
          ? { useResponsesApi: values.openAIUseResponsesApi }
          : undefined;
    }

    let extraHeaders: Record<string, string> | undefined;
    if (values.extraHeaders.length > 0) {
      extraHeaders = values.extraHeaders.reduce<Record<string, string>>(
        (headers, header) => {
          headers[header.key] = header.value ?? "";
          return headers;
        },
        {},
      );
    } else if (mode === "update") {
      extraHeaders = {};
    }

    const connectionInput = {
      id: existingKey?.id ?? "",
      secretKey: secretKey ?? "",
      provider: values.provider,
      adapter: values.adapter,
      baseURL:
        values.baseURL ||
        (mode === "update" &&
        (currentAdapter === LLMAdapter.TypeSafe ||
          currentAdapter === LLMAdapter.OpenAI)
          ? null
          : undefined),
      withDefaultModels: isCustomModelsRequired(currentAdapter)
        ? false
        : values.withDefaultModels,
      config,
      customModels: values.customModels
        .map((m) => m.value.trim())
        .filter(Boolean),
      extraHeaders,
    };

    try {
      let testResult;
      if (owner.scope === "project") {
        const input = {
          ...connectionInput,
          projectId: owner.projectId,
          bedrockExternalIdNonce,
        };
        testResult =
          mode === "create"
            ? await mutTestLLMApiKey.mutateAsync(input)
            : await mutTestUpdateLLMApiKey.mutateAsync(input);
      } else {
        const input = {
          ...connectionInput,
          orgId: owner.organizationId,
          bedrockExternalIdNonce,
        };
        testResult =
          mode === "create"
            ? await mutTestOrganizationLlmApiKey.mutateAsync(input)
            : await mutTestUpdateOrganizationLlmApiKey.mutateAsync(input);
      }

      if (!testResult.success) throw new Error(testResult.error);
    } catch (error) {
      showSaveError(
        error instanceof Error
          ? error.message
          : "Could not verify the API key.",
      );
      return;
    }

    let mutation;
    if (owner.scope === "project") {
      const input = {
        ...connectionInput,
        projectId: owner.projectId,
        bedrockExternalIdNonce,
      };
      mutation =
        mode === "create"
          ? mutCreateLlmApiKey.mutateAsync(input)
          : mutUpdateLlmApiKey.mutateAsync(input);
    } else {
      const input = {
        ...connectionInput,
        orgId: owner.organizationId,
        bedrockExternalIdNonce,
      };
      mutation =
        mode === "create"
          ? mutCreateOrganizationLlmApiKey.mutateAsync(input)
          : mutUpdateOrganizationLlmApiKey.mutateAsync(input);
    }

    return mutation
      .then(() => {
        const eventProps = { adapter: values.adapter };
        if (owner.scope === "project") {
          capture(
            mode === "create"
              ? "project_settings:llm_api_key_create"
              : "project_settings:llm_api_key_update",
            eventProps,
          );
        } else {
          capture(
            mode === "create"
              ? "organization_settings:llm_api_key_create"
              : "organization_settings:llm_api_key_update",
            eventProps,
          );
        }
        form.reset();
        onSuccess();
      })
      .catch((error) => {
        reportTrpcErrorWithoutToast(error, "llm-api-keys");
        showSaveError(
          error instanceof Error
            ? error.message
            : "Could not save the connection.",
        );
      });
  }

  return (
    <Form {...form}>
      <form
        className="flex flex-col gap-4 overflow-auto"
        onSubmit={(e) => {
          e.stopPropagation(); // Prevent event bubbling to parent forms
          form.handleSubmit(onSubmit, handleInvalidSubmit)(e);
        }}
      >
        <DialogBody>
          {/* LLM adapter */}
          <FormField
            control={form.control}
            name="adapter"
            render={({ field }) => (
              <FormItem>
                <FormLabel>LLM adapter</FormLabel>
                <FormDescription>
                  Schema that is accepted at that provider endpoint.
                </FormDescription>
                <Select
                  open={adapterSelectOpen}
                  onOpenChange={setAdapterSelectOpen}
                  value={showOtherModelInfo ? OTHER_MODEL_OPTION : field.value}
                  onValueChange={(value) => {
                    if (value === OTHER_MODEL_OPTION) {
                      setShowOtherModelInfo(true);
                      return;
                    }
                    setShowOtherModelInfo(false);
                    // Only reset the base URL when the adapter actually
                    // changes. Bouncing through the "other model" sentinel and
                    // back to the same adapter looks like a value change to
                    // Radix, but must not wipe a custom base URL the user
                    // already entered.
                    if (value !== field.value) {
                      form.setValue(
                        "baseURL",
                        getCustomizedBaseURL(value as LLMAdapter),
                      );
                      form.setValue(
                        "typeSafeUpstream",
                        TYPESAFE_UPSTREAMS[0].id,
                      );
                      customTypeSafeBaseURLDraft.current = "";
                    }
                    field.onChange(value as LLMAdapter);
                  }}
                  disabled={isFieldDisabled("adapter")}
                >
                  <FormControl>
                    <SelectTrigger>
                      <SelectValue placeholder="Select a LLM provider" />
                    </SelectTrigger>
                  </FormControl>
                  <SelectContent>
                    {adapterOptions.map((provider) => (
                      <SelectItem value={provider} key={provider}>
                        {ADAPTER_PICKER_LABELS[provider] ?? provider}
                      </SelectItem>
                    ))}
                    {mode === "create" && (
                      <SelectItem value={OTHER_MODEL_OPTION}>
                        other model
                      </SelectItem>
                    )}
                  </SelectContent>
                </Select>
                <FormMessage />
              </FormItem>
            )}
          />

          {showOtherModelInfo && (
            <Banner
              actions={[
                {
                  text: "Learn more about supported providers",
                  href: "https://langfuse.com/docs/administration/llm-connection#supported-providers",
                },
              ]}
            >
              You can use any model provider as LLM connection that supports one
              of the adapters in the list. Many providers support the OpenAI API
              schema, such as Z.ai, OpenRouter, Qwen, Mistral, Hugging Face, and
              more. Just replace the API Base URL with the endpoint for the
              model, and add your provider&apos;s custom model names and api
              key.
            </Banner>
          )}

          {!showOtherModelInfo && (
            <>
              {/* Provider name */}
              <FormField
                control={form.control}
                name="provider"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Provider name</FormLabel>
                    <FormDescription>
                      Key to identify the connection within Langfuse. Cannot
                      contain colons.
                    </FormDescription>
                    <FormControl>
                      <Input
                        {...field}
                        placeholder={`e.g. ${currentAdapter}`}
                        disabled={isFieldDisabled("provider")}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              {/* Decision-model upstream: which gateway serves Jev */}
              {currentAdapter === LLMAdapter.TypeSafe && (
                <FormField
                  control={form.control}
                  name="typeSafeUpstream"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Upstream</FormLabel>
                      <FormDescription>
                        Provider that serves the Jev decision model. Vercel AI
                        Gateway, OpenRouter, and custom gateways expose
                        TypeSafe&apos;s API, so evaluators behave the same on
                        every upstream.
                      </FormDescription>
                      <FormControl>
                        <TypeSafeUpstreamCards
                          aria-label="Upstream"
                          value={field.value}
                          onValueChange={(id) => {
                            if (field.value === "custom") {
                              customTypeSafeBaseURLDraft.current =
                                form.getValues("baseURL");
                            }
                            field.onChange(id);
                            form.setValue(
                              "baseURL",
                              id === "custom"
                                ? customTypeSafeBaseURLDraft.current
                                : (TYPESAFE_UPSTREAMS.find(
                                    (upstream) => upstream.id === id,
                                  )?.baseURL ?? ""),
                            );
                          }}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              )}

              {currentAdapter === LLMAdapter.TypeSafe &&
                currentTypeSafeUpstream.id === "custom" && (
                  <FormField
                    control={form.control}
                    name="baseURL"
                    render={({ field, fieldState }) => (
                      <FormItem>
                        <FormLabel>Custom base URL</FormLabel>
                        <FormDescription>
                          Base URL of a TypeSafe-compatible API, e.g.{" "}
                          <code>https://gateway.example.com/typesafe/v1</code>.
                          Langfuse appends <code>/systemone</code>, so leave it
                          out.
                        </FormDescription>
                        <FormControl>
                          <DesignSystemInput
                            {...field}
                            error={Boolean(fieldState.error)}
                            placeholder="https://gateway.example.com/v1"
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                )}

              {/* API Key or AWS Credentials or Vertex AI Credentials */}
              {currentAdapter === LLMAdapter.Bedrock ? (
                <>
                  <FormField
                    control={form.control}
                    name="authMethod"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Authentication Method</FormLabel>
                        <FormDescription>
                          Select how Langfuse should authenticate to Bedrock.
                        </FormDescription>
                        <FormControl>
                          <div className="w-full">
                            <Tabs
                              value={field.value}
                              onValueChange={(value) =>
                                field.onChange(value as BedrockAuthMethod)
                              }
                            >
                              <Tabs.List
                                variant="inset"
                                layout="full"
                                gap="sm"
                                size="md"
                              >
                                <Tabs.Trigger
                                  value={AuthMethod.AccessKeys}
                                  label="AWS access keys"
                                />
                                <Tabs.Trigger
                                  value={AuthMethod.ApiKey}
                                  label="API key"
                                />
                                <Tabs.Trigger
                                  value={AuthMethod.IamRole}
                                  label="IAM role"
                                  disabled={
                                    iamRoleDisabledReason
                                      ? {
                                          disabledReason: iamRoleDisabledReason,
                                        }
                                      : isIamRoleDisabled
                                  }
                                  icon={isIamRoleDisabled ? Lock : undefined}
                                />
                              </Tabs.List>
                            </Tabs>
                          </div>
                        </FormControl>
                        {iamRoleDisabledReason ? (
                          <FormDescription>
                            {iamRoleDisabledReason}
                          </FormDescription>
                        ) : null}
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={form.control}
                    name="awsRegion"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>AWS Region</FormLabel>
                        <FormDescription>
                          {mode === "update" &&
                            existingKey?.config &&
                            (existingKey.config as BedrockConfig).region && (
                              <span className="text-sm">
                                Current:{" "}
                                <code className="bg-muted rounded px-1 py-0.5">
                                  {(existingKey.config as BedrockConfig).region}
                                </code>
                              </span>
                            )}
                        </FormDescription>
                        <FormControl>
                          <Input
                            {...field}
                            placeholder={
                              mode === "update" && existingKey?.config
                                ? ((existingKey.config as BedrockConfig)
                                    .region ?? "")
                                : "e.g., us-east-1"
                            }
                            data-1p-ignore
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  {currentAuthMethod === AuthMethod.IamRole && (
                    <>
                      <FormField
                        control={form.control}
                        name="bedrockRoleArn"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>Role ARN</FormLabel>
                            <FormDescription>
                              Langfuse assumes this role in your AWS account
                              instead of storing credentials.
                            </FormDescription>
                            <FormControl>
                              <Input
                                {...field}
                                placeholder="arn:aws:iam::123456789012:role/langfuse-bedrock"
                                autoComplete="off"
                                data-1p-ignore
                              />
                            </FormControl>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                      {bedrockIamRoleAuth.crossAccountRoleArn ? (
                        <BedrockRoleSetupInstructions
                          owner={owner}
                          nonce={bedrockExternalIdNonce}
                          connectionId={existingKey?.id}
                          crossAccountRoleArn={
                            bedrockIamRoleAuth.crossAccountRoleArn
                          }
                        />
                      ) : null}
                    </>
                  )}
                  {currentAuthMethod === AuthMethod.ApiKey && (
                    <FormField
                      control={form.control}
                      name="bedrockApiKey"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Bedrock API Key</FormLabel>
                          <FormDescription>
                            {mode === "update" ? (
                              <>
                                Use{" "}
                                <a
                                  href="https://docs.aws.amazon.com/bedrock/latest/userguide/api-keys.html"
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-blue-600 underline hover:text-blue-800"
                                >
                                  Amazon Bedrock API keys
                                </a>{" "}
                                to replace the current authentication.
                              </>
                            ) : (
                              <>
                                Use{" "}
                                <a
                                  href="https://docs.aws.amazon.com/bedrock/latest/userguide/api-keys.html"
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-blue-600 underline hover:text-blue-800"
                                >
                                  Amazon Bedrock API keys
                                </a>
                                .
                              </>
                            )}
                          </FormDescription>
                          <FormControl>
                            <PasswordInput
                              {...field}
                              placeholder={
                                mode === "update"
                                  ? isKeepingCurrentBedrockAuthMethod &&
                                    existingKey?.displaySecretKey
                                    ? `${existingKey.displaySecretKey} (preserved unless replaced)`
                                    : "Enter Bedrock API key"
                                  : undefined
                              }
                              autoComplete="off"
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  )}
                  {currentAuthMethod === AuthMethod.AccessKeys && (
                    <>
                      <FormField
                        control={form.control}
                        name="awsAccessKeyId"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>
                              AWS Access Key ID
                              {!isLangfuseCloud && (
                                <span className="text-muted-foreground font-normal">
                                  {" "}
                                  (optional)
                                </span>
                              )}
                            </FormLabel>
                            <FormDescription>
                              {mode === "update"
                                ? isKeepingCurrentBedrockAuthMethod
                                  ? "Leave empty to keep existing credentials. To update, provide both Access Key ID and Secret Access Key."
                                  : "Provide both Access Key ID and Secret Access Key."
                                : isLangfuseCloud
                                  ? "These should be long-lived credentials for an AWS user with `bedrock:InvokeModel` permission."
                                  : "For self-hosted deployments, AWS credentials are optional. When omitted, authentication will use the AWS SDK default credential provider chain."}
                            </FormDescription>
                            <FormControl>
                              <Input
                                {...field}
                                placeholder={
                                  mode === "update"
                                    ? isUsingDefaultAwsCredentialsForCurrentAuthMethod
                                      ? "Using default AWS credentials"
                                      : isKeepingCurrentBedrockAuthMethod
                                        ? "•••••••• (existing credentials preserved if empty)"
                                        : "Enter AWS access key ID"
                                    : undefined
                                }
                                autoComplete="off"
                                data-1p-ignore
                              />
                            </FormControl>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                      <FormField
                        control={form.control}
                        name="awsSecretAccessKey"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>
                              AWS Secret Access Key
                              {!isLangfuseCloud && (
                                <span className="text-muted-foreground font-normal">
                                  {" "}
                                  (optional)
                                </span>
                              )}
                            </FormLabel>
                            <FormControl>
                              <PasswordInput
                                {...field}
                                placeholder={
                                  mode === "update"
                                    ? isUsingDefaultAwsCredentialsForCurrentAuthMethod
                                      ? "Using default AWS credentials"
                                      : isKeepingCurrentBedrockAuthMethod &&
                                          existingKey?.displaySecretKey
                                        ? `${existingKey.displaySecretKey} (preserved if empty)`
                                        : "Enter AWS secret access key"
                                    : undefined
                                }
                                autoComplete="off"
                              />
                            </FormControl>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                    </>
                  )}
                  {!isLangfuseCloud &&
                    currentAuthMethod === AuthMethod.AccessKeys && (
                      <div className="text-muted-foreground space-y-2 border-l-2 border-blue-200 pl-4 text-sm">
                        <p>
                          <strong>Default credential provider chain:</strong>{" "}
                          When AWS credentials are omitted, the system will
                          automatically check for credentials in this order:
                        </p>
                        <ul className="ml-2 list-inside list-disc space-y-1">
                          <li>
                            Environment variables (AWS_ACCESS_KEY_ID,
                            AWS_SECRET_ACCESS_KEY)
                          </li>
                          <li>AWS credentials file (~/.aws/credentials)</li>
                          <li>IAM roles for EC2 instances</li>
                          <li>IAM roles for ECS tasks</li>
                        </ul>
                        <p>
                          <a
                            href="https://docs.aws.amazon.com/sdk-for-javascript/v3/developer-guide/setting-credentials-node.html"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-blue-600 underline hover:text-blue-800"
                          >
                            Learn more about AWS credential providers →
                          </a>
                        </p>
                      </div>
                    )}
                </>
              ) : currentAdapter === LLMAdapter.VertexAI ? (
                <>
                  {/* Vertex AI ADC option for self-hosted only, create mode only */}
                  {!isLangfuseCloud && mode === "create" && (
                    <FormItem>
                      <span className="flex">
                        <span className="flex-1">
                          <FormLabel>
                            Use Application Default Credentials (ADC)
                          </FormLabel>
                          <FormDescription>
                            When enabled, authentication uses the GCP
                            environment&apos;s default credentials instead of a
                            service account key.
                          </FormDescription>
                        </span>
                        <FormControl>
                          <Switch
                            checked={
                              form.watch("secretKey") ===
                              VERTEXAI_USE_DEFAULT_CREDENTIALS
                            }
                            onCheckedChange={(checked) => {
                              if (checked) {
                                form.setValue(
                                  "secretKey",
                                  VERTEXAI_USE_DEFAULT_CREDENTIALS,
                                );
                              } else {
                                form.setValue("secretKey", "");
                              }
                            }}
                          />
                        </FormControl>
                      </span>
                    </FormItem>
                  )}

                  {/* Service Account Key - hidden when ADC is enabled */}
                  {(isLangfuseCloud ||
                    form.watch("secretKey") !==
                      VERTEXAI_USE_DEFAULT_CREDENTIALS) && (
                    <FormField
                      control={form.control}
                      name="secretKey"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>GCP Service Account Key (JSON)</FormLabel>
                          <FormDescription>
                            {isLangfuseCloud
                              ? "Your API keys are stored encrypted on our servers."
                              : "Your API keys are stored encrypted in your database."}
                          </FormDescription>
                          <FormDescription className="text-dark-yellow">
                            Paste your GCP service account JSON key here. The
                            service account must have `Vertex AI User` role
                            permissions. Example JSON:
                            <pre className="text-xs">
                              {`{
  "type": "service_account",
  "project_id": "<project_id>",
  "private_key_id": "<private_key_id>",
  "private_key": "<private_key>",
  "client_email": "<client_email>",
  "client_id": "<client_id>",
  "auth_uri": "<auth_uri>",
  "token_uri": "<token_uri>",
  "auth_provider_x509_cert_url": "<auth_provider_x509_cert_url>",
  "client_x509_cert_url": "<client_x509_cert_url>",
}`}
                            </pre>
                          </FormDescription>
                          <FormControl>
                            <PasswordInput
                              {...field}
                              placeholder={
                                mode === "update"
                                  ? existingKey?.displaySecretKey
                                  : '{"type": "service_account", ...}'
                              }
                              autoComplete="off"
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  )}

                  {/* ADC info box for self-hosted */}
                  {!isLangfuseCloud &&
                    form.watch("secretKey") ===
                      VERTEXAI_USE_DEFAULT_CREDENTIALS && (
                      <div className="text-muted-foreground space-y-2 border-l-2 border-blue-200 pl-4 text-sm">
                        <p>
                          <strong>
                            Application Default Credentials (ADC):
                          </strong>{" "}
                          When enabled, the system will automatically check for
                          credentials in this order:
                        </p>
                        <ul className="ml-2 list-inside list-disc space-y-1">
                          <li>
                            Environment variable
                            (GOOGLE_APPLICATION_CREDENTIALS)
                          </li>
                          <li>
                            gcloud CLI credentials (gcloud auth
                            application-default login)
                          </li>
                          <li>GKE Workload Identity</li>
                          <li>Cloud Run service account</li>
                          <li>
                            GCE instance service account (metadata service)
                          </li>
                        </ul>
                        <p>
                          <a
                            href="https://cloud.google.com/docs/authentication/application-default-credentials"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-blue-600 underline hover:text-blue-800"
                          >
                            Learn more about GCP Application Default Credentials
                            →
                          </a>
                        </p>
                      </div>
                    )}
                </>
              ) : (
                <>
                  {currentAdapter === LLMAdapter.Azure && (
                    <FormField
                      control={form.control}
                      name="azureAuthMethod"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Authentication method</FormLabel>
                          <FormDescription>
                            Select how Langfuse should authenticate to Azure.
                          </FormDescription>
                          <FormControl>
                            <div className="w-full">
                              <Tabs
                                value={field.value}
                                onValueChange={(value) =>
                                  field.onChange(value as AzureAuthMethod)
                                }
                              >
                                <Tabs.List
                                  variant="inset"
                                  layout="full"
                                  gap="sm"
                                  size="md"
                                >
                                  <Tabs.Trigger
                                    value={AuthMethod.ApiKey}
                                    label="API key"
                                  />
                                  <Tabs.Trigger
                                    value={AuthMethod.ServicePrincipal}
                                    label="Service principal"
                                    disabled={
                                      azureEntraIdDisabledReason
                                        ? {
                                            disabledReason:
                                              azureEntraIdDisabledReason,
                                          }
                                        : false
                                    }
                                    icon={
                                      azureEntraIdDisabledReason
                                        ? Lock
                                        : undefined
                                    }
                                  />
                                </Tabs.List>
                              </Tabs>
                            </div>
                          </FormControl>
                          {azureEntraIdDisabledReason ? (
                            <FormDescription>
                              {azureEntraIdDisabledReason}
                            </FormDescription>
                          ) : null}
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  )}
                  {currentAdapter === LLMAdapter.Azure &&
                  currentAzureAuthMethod === AuthMethod.ServicePrincipal ? (
                    <div className="ph-no-capture flex flex-col gap-4">
                      <p className="text-muted-foreground text-sm">
                        Langfuse exchanges this Microsoft Entra ID app
                        registration for short-lived bearer tokens. Grant the
                        app the <code>Cognitive Services OpenAI User</code> role
                        on the Azure OpenAI resource.
                        {usesAzureServicePrincipal
                          ? " Leave all fields empty to keep the current credentials, unless you change the base URL."
                          : null}
                      </p>
                      <FormField
                        control={form.control}
                        name="azureTenantId"
                        render={({ field, fieldState }) => (
                          <FormItem>
                            <FormLabel>Tenant ID</FormLabel>
                            <FormControl>
                              <DesignSystemInput
                                {...field}
                                error={Boolean(fieldState.error)}
                                placeholder="Directory (tenant) ID"
                                autoComplete="off"
                                data-1p-ignore
                              />
                            </FormControl>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                      <FormField
                        control={form.control}
                        name="azureClientId"
                        render={({ field, fieldState }) => (
                          <FormItem>
                            <FormLabel>Client ID</FormLabel>
                            <FormControl>
                              <DesignSystemInput
                                {...field}
                                error={Boolean(fieldState.error)}
                                placeholder="Application (client) ID"
                                autoComplete="off"
                                data-1p-ignore
                              />
                            </FormControl>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                      <FormField
                        control={form.control}
                        name="azureClientSecret"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>Client secret</FormLabel>
                            <FormDescription>
                              {isLangfuseCloud
                                ? "Your credentials are stored encrypted on our servers."
                                : "Your credentials are stored encrypted in your database."}
                            </FormDescription>
                            <FormControl>
                              <PasswordInput
                                {...field}
                                placeholder={
                                  usesAzureServicePrincipal
                                    ? "Leave blank to keep current credentials"
                                    : undefined
                                }
                                autoComplete="new-password"
                              />
                            </FormControl>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                    </div>
                  ) : (
                    <FormField
                      control={form.control}
                      name="secretKey"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>
                            {currentAdapter === LLMAdapter.TypeSafe
                              ? currentTypeSafeUpstream.apiKeyLabel
                              : "API Key"}
                          </FormLabel>
                          <FormDescription>
                            {isLangfuseCloud
                              ? "Your API keys are stored encrypted on our servers."
                              : "Your API keys are stored encrypted in your database."}
                          </FormDescription>
                          <FormControl>
                            <PasswordInput
                              {...field}
                              placeholder={
                                mode === "update"
                                  ? existingKey?.displaySecretKey
                                  : undefined
                              }
                              autoComplete="off"
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  )}
                </>
              )}

              {/* Azure Base URL - Always required for Azure */}
              {currentAdapter === LLMAdapter.Azure && (
                <FormField
                  control={form.control}
                  name="baseURL"
                  render={({ field, fieldState }) => (
                    <FormItem>
                      <FormLabel>API Base URL</FormLabel>
                      <FormDescription>
                        Please add the base URL in the following format (or
                        compatible API):
                        https://&#123;instanceName&#125;.openai.azure.com/openai/deployments
                      </FormDescription>
                      <FormControl>
                        <DesignSystemInput
                          {...field}
                          error={Boolean(fieldState.error)}
                          placeholder="https://your-instance.openai.azure.com/openai/deployments"
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              )}

              {/* Custom models: top-level for Azure/Bedrock */}
              {isCustomModelsRequired(currentAdapter) &&
                renderCustomModelsField()}

              {/* Extra headers - show for Azure in main section (Azure has no advanced settings) */}
              {currentAdapter === LLMAdapter.Azure && renderExtraHeadersField()}

              {hasAdvancedSettings(currentAdapter) && (
                <div className="flex items-center">
                  <Button
                    type="button"
                    variant="link"
                    size="sm"
                    className="flex items-center pl-0"
                    onClick={() =>
                      setShowAdvancedSettings(!showAdvancedSettings)
                    }
                  >
                    <span>
                      {showAdvancedSettings
                        ? "Hide advanced settings"
                        : "Show advanced settings"}
                    </span>
                    <ChevronDown
                      size="base"
                      __rawClassName={`text-foreground-tertiary ml-1 translate-y-px transition-transform ${showAdvancedSettings ? "rotate-180" : "rotate-0"}`}
                    />
                  </Button>
                </div>
              )}

              {hasAdvancedSettings(currentAdapter) && showAdvancedSettings && (
                <div className="space-y-4 border-t pt-4">
                  {/* baseURL: TypeSafe sets it through the upstream cards */}
                  {currentAdapter !== LLMAdapter.TypeSafe && (
                    <FormField
                      control={form.control}
                      name="baseURL"
                      render={({ field, fieldState }) => (
                        <FormItem>
                          <FormLabel>API Base URL</FormLabel>
                          {currentAdapter === LLMAdapter.OpenAI ? (
                            <>
                              <FormDescription>
                                {OPENAI_DATA_RESIDENCY_HINT}
                              </FormDescription>
                              <FormControl>
                                <BaseUrlPicker
                                  presets={openAiBaseUrlPresets}
                                  value={field.value}
                                  error={Boolean(fieldState.error)}
                                  onChange={field.onChange}
                                  onBlur={field.onBlur}
                                  ref={field.ref}
                                />
                              </FormControl>
                            </>
                          ) : (
                            <>
                              <FormDescription>
                                Leave blank to use the default base URL for the
                                given LLM adapter.{" "}
                                {currentAdapter === LLMAdapter.Anthropic && (
                                  <span>
                                    Anthropic default: https://api.anthropic.com
                                    (excluding /v1/messages)
                                  </span>
                                )}
                              </FormDescription>
                              <FormControl>
                                <DesignSystemInput
                                  {...field}
                                  error={Boolean(fieldState.error)}
                                  placeholder="default"
                                />
                              </FormControl>
                            </>
                          )}

                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  )}

                  {/* VertexAI Location */}
                  {currentAdapter === LLMAdapter.VertexAI && (
                    <FormField
                      control={form.control}
                      name="vertexAILocation"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Location (Optional)</FormLabel>
                          <FormDescription>
                            Google Cloud region (e.g., global, us-central1,
                            europe-west4). Defaults to{" "}
                            <span className="font-bold">global</span> as
                            required for Gemini 3 models.
                          </FormDescription>
                          <FormControl>
                            <Input {...field} placeholder="global" />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  )}

                  {/* OpenAI Responses API */}
                  {currentAdapter === LLMAdapter.OpenAI && (
                    <FormField
                      control={form.control}
                      name="openAIUseResponsesApi"
                      render={({ field }) => (
                        <FormItem>
                          <span className="flex">
                            <span className="flex-1">
                              <FormLabel>Use Responses API</FormLabel>
                              <FormDescription>
                                Route OpenAI requests through the Responses API
                                instead of Chat Completions.
                              </FormDescription>
                            </span>

                            <FormControl>
                              <Switch
                                checked={field.value}
                                onCheckedChange={field.onChange}
                              />
                            </FormControl>
                          </span>

                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  )}

                  {/* Extra Headers */}
                  {[
                    LLMAdapter.OpenAI,
                    LLMAdapter.Anthropic,
                    LLMAdapter.TypeSafe,
                  ].includes(currentAdapter) && renderExtraHeadersField()}

                  {/* With default models */}
                  <FormField
                    control={form.control}
                    name="withDefaultModels"
                    render={({ field }) => (
                      <FormItem>
                        <span className="flex">
                          <span className="flex-1">
                            <FormLabel>Enable default models</FormLabel>
                            <FormDescription>
                              Default models for the selected adapter will be
                              available in Langfuse features.
                            </FormDescription>
                          </span>

                          <FormControl>
                            <Switch
                              checked={field.value}
                              onCheckedChange={field.onChange}
                            />
                          </FormControl>
                        </span>

                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  {/* Custom model names */}
                  {!isCustomModelsRequired(currentAdapter) &&
                    renderCustomModelsField()}
                </div>
              )}
            </>
          )}
        </DialogBody>

        <DialogFooter>
          <div className="flex min-w-0 flex-col gap-4">
            {showOtherModelInfo ? (
              <Button
                type="button"
                className="w-full"
                onClick={() => setAdapterSelectOpen(true)}
              >
                Select an adapter
              </Button>
            ) : (
              <Button
                type="submit"
                className="w-full"
                loading={form.formState.isSubmitting}
              >
                {mode === "create" ? "Create connection" : "Save changes"}
              </Button>
            )}
            {form.formState.errors.root && (
              <div className="max-h-32 overflow-y-auto">
                <FormMessage className="break-words wrap-anywhere">
                  {form.formState.errors.root.message}
                </FormMessage>
              </div>
            )}
          </div>
        </DialogFooter>
      </form>
    </Form>
  );
}
