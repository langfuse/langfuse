import { useId, useMemo, useState, type ChangeEvent } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { Info, LifeBuoy, SquareArrowOutUpRight } from "@langfuse/icons";
import {
  GATEWAY_BEDROCK_GUARDRAIL_ROLE_PERMISSION_POLICY,
  STORAGE_ROLE_ARN_INVALID_MESSAGE,
  STORAGE_ROLE_ARN_REGEX,
} from "@langfuse/shared";
import {
  Controller,
  useController,
  useForm,
  type Control,
} from "react-hook-form";
import { z } from "zod";

import {
  ControlledMultiSelectTagInput,
  type MultiSelectTagOption,
} from "@/src/components/design-system/ControlledMultiSelectTagInput/ControlledMultiSelectTagInput";
import {
  Banner,
  type BannerAction,
} from "@/src/components/design-system/Banner/Banner";
import { Button } from "@/src/components/design-system/Button/Button";
import { CustomTooltip } from "@/src/components/design-system/CustomTooltip/CustomTooltip";
import { Form } from "@/src/components/design-system/Form/Form";
import { FormField } from "@/src/components/design-system/FormField/FormField";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { Input } from "@/src/components/design-system/Input/Input";
import { PasswordInput } from "@/src/components/design-system/PasswordInput/PasswordInput";
import { SelectInput } from "@/src/components/design-system/SelectInput/SelectInput";
import { TextLink } from "@/src/components/design-system/TextLink/TextLink";
import type { AsyncAutocompleteOption } from "@/src/components/AsyncAutocompleteInput/AsyncAutocompleteInput";
import type { RevealableExternalId } from "@/src/ee/features/storage-role-auth/components/types";
import {
  ConnectionTestStatus,
  type ConnectionTestFailure,
} from "@/src/features/ai-gateway/components/ConnectionTestStatus/ConnectionTestStatus";
import {
  GatewayBedrockRoleFields,
  type GatewayBedrockAuthMethod,
} from "@/src/features/ai-gateway/components/GatewayBedrockRoleFields/GatewayBedrockRoleFields";
import type { GatewayBedrockRoleAuthState } from "@/src/features/ai-gateway/hooks/useGatewayBedrockRoleAuth";
import { DecisionModelGuardrailFields } from "@/src/features/ai-gateway/components/GatewayGuardrailDialogController/components/GatewayGuardrailFormDialog/components/DecisionModelGuardrailFields/DecisionModelGuardrailFields";
import { DecisionModelGuardrailTestPanel } from "@/src/features/ai-gateway/components/GatewayGuardrailDialogController/components/GatewayGuardrailFormDialog/components/DecisionModelGuardrailTestPanel/DecisionModelGuardrailTestPanel";
import { GatewayGuardrailTestInput } from "@/src/features/ai-gateway/components/GatewayGuardrailDialogController/components/GatewayGuardrailFormDialog/components/GatewayGuardrailTestInput/GatewayGuardrailTestInput";
import {
  GatewayGuardrailTargetsInput,
  type GatewayGuardrailTargetPicker,
} from "@/src/features/ai-gateway/components/GatewayGuardrailDialogController/components/GatewayGuardrailTargetsInput/GatewayGuardrailTargetsInput";
import type { GatewayDecisionModelConnectionsState } from "@/src/features/ai-gateway/components/GatewayGuardrailDialogController/hooks/useGatewayDecisionModelConnections";
import {
  GATEWAY_GUARDRAIL_PRESET_LABELS,
  GATEWAY_GUARDRAIL_TEMPLATES,
  getGuardrailTypeForTemplate,
} from "@/src/features/ai-gateway/constants/gatewayGuardrailTemplates";
import { RegionSelect } from "@/src/features/ai-gateway/components/RegionSelect";
import { bedrockRegionGroups } from "@/src/features/ai-gateway/constants/bedrockRegions";
import { GATEWAY_GUARDRAILS_DOCS_URL } from "@/src/features/ai-gateway/constants/gatewayDocsUrls";
import {
  GATEWAY_GUARDRAIL_ACTION_DESCRIPTIONS,
  GATEWAY_GUARDRAIL_ACTION_LABELS,
  GATEWAY_GUARDRAIL_DEFAULT_REDACTION_LABEL,
  GATEWAY_GUARDRAIL_LIMIT_ERROR_MESSAGE,
  GATEWAY_GUARDRAIL_MAX_CONTAINS_WORD_LENGTH,
  GATEWAY_GUARDRAIL_MAX_CONTAINS_WORDS,
  GATEWAY_GUARDRAIL_MAX_CUSTOM_REGEX_LENGTH,
  GATEWAY_GUARDRAIL_MAX_NAME_LENGTH,
  GATEWAY_GUARDRAIL_MAX_SECRET_PREFIXES,
  GATEWAY_GUARDRAIL_MAX_TARGETS,
  GATEWAY_GUARDRAIL_ORG_SIZE_LIMIT_ERROR_MESSAGE,
  GATEWAY_GUARDRAIL_PREVIEW_TEXT_MAX_LENGTH,
  GATEWAY_GUARDRAIL_RULE_SIZE_LIMIT_ERROR_MESSAGE,
  GATEWAY_GUARDRAIL_SCOPE_DESCRIPTIONS,
  GATEWAY_GUARDRAIL_SCOPE_LABELS,
  GATEWAY_GUARDRAIL_SCOPES,
  GATEWAY_GUARDRAIL_UNICODE_NOT_ALLOWED_ERROR_MESSAGE,
  GATEWAY_GUARDRAIL_UNSUPPORTED_BACKREFERENCE_ERROR_MESSAGE,
  GATEWAY_GUARDRAIL_UNSUPPORTED_LOOKAROUND_ERROR_MESSAGE,
} from "@/src/features/ai-gateway/constants/gatewayGuardrails";
import type { GatewayGuardrailsLimitFeedbackReason } from "@/src/features/ai-gateway/hooks/useOpenGuardrailsLimitFeedback";
import { toDecisionModelQuestionDrafts } from "@/src/features/ai-gateway/fns/toDecisionModelQuestionDrafts";
import {
  GATEWAY_GUARDRAIL_ACTION_SCOPES,
  GATEWAY_GUARDRAIL_PRESET_KEYS,
  GATEWAY_GUARDRAIL_TYPE_CAPABILITIES,
  GATEWAY_EXTERNAL_GUARDRAIL_CONFIG_SCHEMAS,
  GatewayGuardrailCustomRegexSchema,
  GatewayGuardrailRedactionLabelSchema,
  GatewayExternalGuardrailApiKeySchema,
  isExternalGuardrailType,
  guardrailScopeChecksOutput,
  resolveSupportedGuardrailScope,
  splitContainsWordsText,
  supportsEntireInputScope,
  validateSecretPrefix,
  type DecisionModelGuardrailTestQuestionResult,
  type GatewayGuardrailPreset,
  type GatewayGuardrailTemplateKind,
  type GatewayGuardrailUiAction,
  type GatewayExternalGuardrailConfig,
  type GatewayExternalGuardrailType,
  type GatewayLakeraGuardrailConfig,
  type GatewayOpenAiModerationGuardrailConfig,
} from "@/src/features/ai-gateway/types/gatewayGuardrail";
import type { GatewayGuardrailScope } from "@langfuse/shared/src/db";
import { cn } from "@/src/utils/tailwind";

function toActionOption(value: GatewayGuardrailUiAction) {
  const label = GATEWAY_GUARDRAIL_ACTION_LABELS[value];
  return {
    value,
    label,
    explanation: {
      title: label,
      description: GATEWAY_GUARDRAIL_ACTION_DESCRIPTIONS[value],
    },
  };
}

function toScopeSelectOption(value: GatewayGuardrailScope) {
  const label = GATEWAY_GUARDRAIL_SCOPE_LABELS[value];
  return {
    value,
    label,
    explanation: {
      title: label,
      description: GATEWAY_GUARDRAIL_SCOPE_DESCRIPTIONS[value],
    },
  };
}

const OPENAI_MODERATION_REGION_OPTIONS: {
  value: GatewayOpenAiModerationGuardrailConfig["region"];
  label: string;
}[] = [
  { value: "us", label: "US (api.openai.com)" },
  { value: "eu", label: "EU (eu.api.openai.com)" },
];

const LAKERA_REGION_OPTIONS: {
  value: GatewayLakeraGuardrailConfig["region"];
  label: string;
}[] = [
  { value: "eu", label: "EU (eu.api.lakera.ai)" },
  { value: "us", label: "US (us.api.lakera.ai)" },
  {
    value: "ap-southeast-1",
    label: "Singapore (ap-southeast-1.api.lakera.ai)",
  },
];

const SCOPE_OPTIONS_ALL = GATEWAY_GUARDRAIL_SCOPES.map(toScopeSelectOption);
const SCOPE_OPTIONS_BLOCK =
  GATEWAY_GUARDRAIL_ACTION_SCOPES.BLOCK.map(toScopeSelectOption);

const PRESET_VALUE_PREFIX = "preset:";
const CUSTOM_PREFIX_VALUE_PREFIX = "prefix:";
const ADD_PREFIX_VALUE_PREFIX = "add-prefix:";

function createGuardrailFormSchema(
  templateKind: GatewayGuardrailTemplateKind,
  hasSavedApiKey: boolean,
  initialBedrockAuthMethod: GatewayBedrockAuthMethod,
) {
  const guardrailType = getGuardrailTypeForTemplate(templateKind);
  const capabilities = GATEWAY_GUARDRAIL_TYPE_CAPABILITIES[guardrailType];
  return z
    .object({
      name: z
        .string()
        .trim()
        .min(1, "Enter a name for this guardrail")
        .max(
          GATEWAY_GUARDRAIL_MAX_NAME_LENGTH,
          `Name must be at most ${GATEWAY_GUARDRAIL_MAX_NAME_LENGTH} characters`,
        ),
      presets: z.array(z.enum(GATEWAY_GUARDRAIL_PRESET_KEYS)),
      secretPrefixes: z
        .array(z.string())
        .max(
          GATEWAY_GUARDRAIL_MAX_SECRET_PREFIXES,
          `At most ${GATEWAY_GUARDRAIL_MAX_SECRET_PREFIXES} custom prefixes are allowed`,
        ),
      containsText: z.string(),
      customRegex: z.string(),
      externalConfig: z.record(z.string(), z.unknown()),
      apiKey: z.string(),
      bedrockAuthMethod: z.enum(["api_key", "iam_role"]),
      bedrockRoleArn: z.string(),
      action: z.enum(capabilities.actions),
      scope: z.enum(GATEWAY_GUARDRAIL_SCOPES),
      redactionLabel: z.string(),
      targets: z
        .array(z.custom<AsyncAutocompleteOption>())
        .min(1, "Select who this guardrail applies to")
        .max(
          GATEWAY_GUARDRAIL_MAX_TARGETS,
          `Select at most ${GATEWAY_GUARDRAIL_MAX_TARGETS} targets`,
        ),
    })
    .superRefine((values, ctx) => {
      if (
        !(
          GATEWAY_GUARDRAIL_ACTION_SCOPES[
            values.action
          ] as readonly GatewayGuardrailScope[]
        ).includes(values.scope)
      ) {
        ctx.addIssue({
          code: "custom",
          path: ["scope"],
          message: "Block guardrails only evaluate the last turn",
        });
      }
      if (capabilities.supportsRedactionLabel && values.action === "REDACT") {
        const labelResult = GatewayGuardrailRedactionLabelSchema.safeParse(
          values.redactionLabel,
        );
        if (!labelResult.success) {
          ctx.addIssue({
            code: "custom",
            path: ["redactionLabel"],
            message:
              labelResult.error.issues[0]?.message ??
              "Enter a replacement label",
          });
        }
      }
      if (isExternalGuardrailType(guardrailType)) {
        if (
          guardrailType === "BEDROCK" &&
          values.bedrockAuthMethod === "iam_role"
        ) {
          const roleArn = values.bedrockRoleArn.trim();
          if (!roleArn) {
            ctx.addIssue({
              code: "custom",
              path: ["bedrockRoleArn"],
              message: "Role ARN is required.",
            });
          } else if (!STORAGE_ROLE_ARN_REGEX.test(roleArn)) {
            ctx.addIssue({
              code: "custom",
              path: ["bedrockRoleArn"],
              message: STORAGE_ROLE_ARN_INVALID_MESSAGE,
            });
          }
        } else if (!capabilities.usesGatewayConnection) {
          const canKeepSavedApiKey =
            hasSavedApiKey &&
            (guardrailType !== "BEDROCK" ||
              initialBedrockAuthMethod === "api_key");
          if (!canKeepSavedApiKey || values.apiKey.trim()) {
            const apiKeyResult = GatewayExternalGuardrailApiKeySchema.safeParse(
              values.apiKey,
            );
            if (!apiKeyResult.success) {
              ctx.addIssue({
                code: "custom",
                path: ["apiKey"],
                message:
                  apiKeyResult.error.issues[0]?.message ?? "Enter an API key",
              });
            }
          }
        }
        const configResult = GATEWAY_EXTERNAL_GUARDRAIL_CONFIG_SCHEMAS[
          guardrailType
        ].safeParse(values.externalConfig);
        for (const issue of configResult.error?.issues ?? []) {
          ctx.addIssue({
            code: "custom",
            path: ["externalConfig", ...issue.path.map(String)],
            message: issue.message,
          });
        }
        return;
      }
      if (templateKind === "contains") {
        if (splitContainsWordsText(values.containsText).length === 0) {
          ctx.addIssue({
            code: "custom",
            path: ["containsText"],
            message: "Enter at least one word or phrase to match",
          });
        }
        return;
      }
      if (templateKind === "custom_regex") {
        const regexResult = GatewayGuardrailCustomRegexSchema.safeParse(
          values.customRegex,
        );
        if (!regexResult.success) {
          ctx.addIssue({
            code: "custom",
            path: ["customRegex"],
            message:
              regexResult.error.issues[0]?.message ??
              "Enter a regular expression",
          });
        }
        return;
      }
      if (
        values.presets.length === 0 &&
        (templateKind !== "secrets" || values.secretPrefixes.length === 0)
      ) {
        ctx.addIssue({
          code: "custom",
          path: ["presets"],
          message:
            templateKind === "secrets"
              ? "Select at least one secret type or add a custom prefix"
              : "Select at least one pattern to detect",
        });
      }
      for (const prefix of values.secretPrefixes) {
        const error = validateSecretPrefix(prefix);
        if (error) {
          ctx.addIssue({
            code: "custom",
            path: ["secretPrefixes"],
            message: error,
          });
          break;
        }
      }
    });
}

type GuardrailFormSchemaValues = z.infer<
  ReturnType<typeof createGuardrailFormSchema>
>;

export type GatewayGuardrailFormValues = {
  name: string;
  presets: GatewayGuardrailPreset[];
  secretPrefixes: string[];
  containsWords: string[];
  customRegex?: string | null;
  /** Set for external guardrails; a blank `apiKey` keeps the saved key. */
  external?: {
    type: GatewayExternalGuardrailType;
    config: GatewayExternalGuardrailConfig;
    apiKey?: string;
    bedrockExternalIdNonce?: string;
  };
  action: GatewayGuardrailUiAction;
  scope?: GatewayGuardrailScope;
  redactionLabel?: string;
  targets: AsyncAutocompleteOption[];
};

export type ExternalGuardrailTestOutcome = {
  status: "pending" | "success" | "error";
  failure?: ConnectionTestFailure;
  decisionModelResults?: DecisionModelGuardrailTestQuestionResult[];
};

export type ExternalGuardrailTestControl = {
  isPending: boolean;
  outcome: ExternalGuardrailTestOutcome | null;
  onTest: (
    values: GatewayGuardrailFormValues,
    options?: { sampleInput?: string },
  ) => void;
};

type CustomRegexPreviewResult = {
  valid: boolean;
  error?: string;
  errorCode?: string;
  matches: Array<{ start: number; end: number }>;
  truncated?: boolean;
};

export type CustomRegexPreviewControl = {
  pattern: string;
  text: string;
  isFetching: boolean;
  result: CustomRegexPreviewResult | null;
  onChange: (pattern: string, text: string) => void;
};

type ContainsWordsPreviewResult = CustomRegexPreviewResult & {
  wordCount?: number;
};

export type ContainsWordsPreviewControl = {
  containsText: string;
  text: string;
  isFetching: boolean;
  result: ContainsWordsPreviewResult | null;
  onChange: (containsText: string, text: string) => void;
};

export type GatewayGuardrailFormDialogProps = {
  submitLabel: string;
  templateKind: GatewayGuardrailTemplateKind;
  availablePresets: readonly GatewayGuardrailPreset[];
  initialValues: GatewayGuardrailFormValues;
  initialTestText?: string;
  /** True when editing an existing guardrail. */
  isEditMode?: boolean;
  /** True when editing an existing external guardrail so a blank key keeps the saved secret. */
  hasSavedApiKey?: boolean;
  externalTest?: ExternalGuardrailTestControl;
  bedrockRoleAuth?: GatewayBedrockRoleAuthState;
  decisionModelConnections?: GatewayDecisionModelConnectionsState;
  gatewayModelsHref?: string;
  containsWordsPreview?: ContainsWordsPreviewControl;
  customRegexPreview?: CustomRegexPreviewControl;
  targetPicker: GatewayGuardrailTargetPicker;
  isSubmitting: boolean;
  errorMessage: string | null;
  onContactSupport?: (reason?: GatewayGuardrailsLimitFeedbackReason) => void;
  onSubmit: (values: GatewayGuardrailFormValues) => void;
};

export function GatewayGuardrailFormDialog({
  submitLabel,
  templateKind,
  availablePresets,
  initialValues,
  initialTestText = "",
  isEditMode = false,
  hasSavedApiKey = false,
  externalTest,
  bedrockRoleAuth,
  decisionModelConnections,
  gatewayModelsHref,
  containsWordsPreview,
  customRegexPreview,
  targetPicker,
  isSubmitting,
  errorMessage,
  onContactSupport,
  onSubmit,
}: GatewayGuardrailFormDialogProps) {
  const formId = useId();
  const [testText, setTestText] = useState(initialTestText);
  const initialBedrockRoleArn =
    initialValues.external?.type === "BEDROCK" &&
    "roleArn" in initialValues.external.config
      ? (initialValues.external.config.roleArn ?? "")
      : "";
  const initialBedrockAuthMethod: GatewayBedrockAuthMethod =
    initialBedrockRoleArn ? "iam_role" : "api_key";

  const schema = useMemo(
    () =>
      createGuardrailFormSchema(
        templateKind,
        hasSavedApiKey,
        initialBedrockAuthMethod,
      ),
    [templateKind, hasSavedApiKey, initialBedrockAuthMethod],
  );
  const form = useForm<GuardrailFormSchemaValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      name: initialValues.name,
      presets: initialValues.presets,
      secretPrefixes: initialValues.secretPrefixes,
      containsText: initialValues.containsWords.join("\n"),
      customRegex: initialValues.customRegex ?? "",
      externalConfig: toExternalConfigFormValues(
        templateKind,
        initialValues.external?.config,
      ),
      apiKey: "",
      bedrockAuthMethod: initialBedrockAuthMethod,
      bedrockRoleArn: initialBedrockRoleArn,
      action: initialValues.action,
      scope: resolveSupportedGuardrailScope(
        initialValues.action,
        initialValues.scope ?? "LAST_TURN",
      ),
      redactionLabel:
        initialValues.redactionLabel ??
        GATEWAY_GUARDRAIL_DEFAULT_REDACTION_LABEL,
      targets: initialValues.targets,
    },
    mode: "onChange",
  });

  const selectedPresets = form.watch("presets");
  const secretPrefixes = form.watch("secretPrefixes");
  const containsText = form.watch("containsText");
  const customRegex = form.watch("customRegex");
  const externalConfig = form.watch("externalConfig");
  const apiKey = form.watch("apiKey");
  const bedrockAuthMethod = form.watch("bedrockAuthMethod");
  const bedrockRoleArn = form.watch("bedrockRoleArn");
  const selectedAction = form.watch("action");
  const selectedScope = form.watch("scope");
  const checksOutput = guardrailScopeChecksOutput(selectedScope);
  const isContains = templateKind === "contains";
  const rawContainsWords = useMemo(
    () => (isContains ? splitContainsWordsText(containsText) : []),
    [isContains, containsText],
  );
  const guardrailType = getGuardrailTypeForTemplate(templateKind);
  const capabilities = GATEWAY_GUARDRAIL_TYPE_CAPABILITIES[guardrailType];
  const activeTemplate =
    GATEWAY_GUARDRAIL_TEMPLATES.find(
      (template) => template.id === templateKind,
    ) ?? null;
  const externalTemplate = activeTemplate?.external ?? null;
  const templateNotice = activeTemplate?.notice ?? null;
  const isExternal = externalTemplate !== null;
  const isTesting = externalTest?.isPending ?? false;
  const isBusy = isSubmitting || isTesting;
  const isBedrockIamRole =
    guardrailType === "BEDROCK" && bedrockAuthMethod === "iam_role";
  const isApiKeyReady =
    (hasSavedApiKey &&
      (guardrailType !== "BEDROCK" || initialBedrockAuthMethod === "api_key") &&
      apiKey.trim().length === 0) ||
    GatewayExternalGuardrailApiKeySchema.safeParse(apiKey).success;
  const isCredentialReady =
    capabilities.usesGatewayConnection ||
    (isBedrockIamRole
      ? STORAGE_ROLE_ARN_REGEX.test(bedrockRoleArn.trim())
      : isApiKeyReady);
  const canTestExternal =
    isExternalGuardrailType(guardrailType) &&
    isCredentialReady &&
    GATEWAY_EXTERNAL_GUARDRAIL_CONFIG_SCHEMAS[guardrailType].safeParse(
      externalConfig,
    ).success;
  const decisionModelTestKey =
    templateKind === "decision_model"
      ? JSON.stringify({
          config: externalConfig,
          sampleInput: testText.trim(),
        })
      : null;
  const [lastDecisionModelTestKey, setLastDecisionModelTestKey] = useState<
    string | null
  >(() => (externalTest?.outcome ? decisionModelTestKey : null));
  const decisionModelTestOutcome =
    externalTest?.outcome &&
    (externalTest.outcome.status === "pending" ||
      lastDecisionModelTestKey === decisionModelTestKey)
      ? externalTest.outcome
      : null;

  const activeContainsWordsPreview =
    isContains &&
    containsWordsPreview &&
    containsWordsPreview.containsText === containsText
      ? containsWordsPreview.result
      : null;
  const containsWordsServerError =
    activeContainsWordsPreview && !activeContainsWordsPreview.valid
      ? (activeContainsWordsPreview.error ?? "Enter valid words or phrases")
      : undefined;
  const containsWordsServerErrorCode =
    activeContainsWordsPreview && !activeContainsWordsPreview.valid
      ? activeContainsWordsPreview.errorCode
      : undefined;
  const isCurrentContainsWordsPreview =
    Boolean(activeContainsWordsPreview?.valid) &&
    containsWordsPreview?.text ===
      testText.slice(0, GATEWAY_GUARDRAIL_PREVIEW_TEXT_MAX_LENGTH);
  const containsWordsMatches = isCurrentContainsWordsPreview
    ? (activeContainsWordsPreview?.matches ?? [])
    : [];
  const containsWordsTruncated = isCurrentContainsWordsPreview
    ? Boolean(activeContainsWordsPreview?.truncated)
    : false;
  const containsEntryCount =
    activeContainsWordsPreview?.wordCount ?? rawContainsWords.length;

  const isCustomRegex = templateKind === "custom_regex";
  const activeCustomRegexPreview =
    isCustomRegex &&
    customRegexPreview &&
    customRegexPreview.pattern === customRegex
      ? customRegexPreview.result
      : null;
  const customRegexServerError =
    activeCustomRegexPreview && !activeCustomRegexPreview.valid
      ? (activeCustomRegexPreview.error ?? "Invalid regular expression")
      : undefined;
  const customRegexServerErrorCode =
    activeCustomRegexPreview && !activeCustomRegexPreview.valid
      ? activeCustomRegexPreview.errorCode
      : undefined;
  const isCurrentCustomRegexPreview =
    Boolean(activeCustomRegexPreview?.valid) &&
    customRegexPreview?.text ===
      testText.slice(0, GATEWAY_GUARDRAIL_PREVIEW_TEXT_MAX_LENGTH);
  const customRegexMatches = isCurrentCustomRegexPreview
    ? (activeCustomRegexPreview?.matches ?? [])
    : [];
  const customRegexTruncated = isCurrentCustomRegexPreview
    ? Boolean(activeCustomRegexPreview?.truncated)
    : false;

  const toFormValues = (
    values: GuardrailFormSchemaValues,
    forSubmit: boolean,
  ): GatewayGuardrailFormValues => {
    if (isExternalGuardrailType(guardrailType)) {
      const parsedConfig = GATEWAY_EXTERNAL_GUARDRAIL_CONFIG_SCHEMAS[
        guardrailType
      ].parse(values.externalConfig);
      if (
        guardrailType === "BEDROCK" &&
        values.bedrockAuthMethod === "iam_role"
      ) {
        const roleArn = values.bedrockRoleArn.trim();
        const isUnchangedRole =
          forSubmit &&
          hasSavedApiKey &&
          initialBedrockAuthMethod === "iam_role" &&
          roleArn === initialBedrockRoleArn;
        return {
          name: values.name.trim(),
          presets: [],
          secretPrefixes: [],
          containsWords: [],
          customRegex: null,
          external: {
            type: guardrailType,
            config: {
              ...parsedConfig,
              ...(roleArn ? { roleArn } : {}),
            } as GatewayExternalGuardrailConfig,
            ...(isUnchangedRole || !roleArn
              ? {}
              : { apiKey: JSON.stringify({ roleArn }) }),
            bedrockExternalIdNonce: bedrockRoleAuth?.nonce,
          },
          action: values.action,
          scope: values.scope,
          targets: values.targets,
        };
      }
      const apiKey = capabilities.usesGatewayConnection
        ? ""
        : values.apiKey.trim();
      return {
        name: values.name.trim(),
        presets: [],
        secretPrefixes: [],
        containsWords: [],
        customRegex: null,
        external: {
          type: guardrailType,
          config: parsedConfig,
          ...(apiKey ? { apiKey } : {}),
        },
        action: values.action,
        scope: values.scope,
        targets: values.targets,
      };
    }
    const redactionLabel =
      values.action === "REDACT" ? values.redactionLabel.trim() : undefined;
    return {
      name: values.name.trim(),
      presets:
        templateKind === "contains" || templateKind === "custom_regex"
          ? initialValues.presets
          : values.presets,
      secretPrefixes:
        templateKind === "secrets"
          ? values.secretPrefixes
          : initialValues.secretPrefixes,
      containsWords:
        templateKind === "contains"
          ? splitContainsWordsText(values.containsText)
          : initialValues.containsWords,
      customRegex:
        templateKind === "custom_regex"
          ? values.customRegex
          : initialValues.customRegex,
      action: values.action,
      scope: values.scope,
      redactionLabel,
      targets: values.targets,
    };
  };

  const handleContainsTextChange = (nextText: string) => {
    containsWordsPreview?.onChange(nextText, testText);
  };

  const handleCustomRegexChange = (nextPattern: string) => {
    customRegexPreview?.onChange(nextPattern, testText);
  };

  const handleTestTextChange = (nextText: string) => {
    setTestText(nextText);
    if (isContains) {
      containsWordsPreview?.onChange(containsText, nextText);
    }
    if (isCustomRegex) {
      customRegexPreview?.onChange(customRegex, nextText);
    }
  };

  const handleValidSubmit = (values: GuardrailFormSchemaValues) => {
    onSubmit(toFormValues(values, true));
  };

  const handleTestExternal = () => {
    externalTest?.onTest(toFormValues(form.getValues(), false));
  };

  const handleBedrockAuthMethodChange = () => {
    form.clearErrors(["apiKey", "bedrockRoleArn"]);
  };

  const handleTestDecisionModel = () => {
    const trimmedSample = testText.trim();
    if (!trimmedSample) return;
    setLastDecisionModelTestKey(decisionModelTestKey);
    externalTest?.onTest(toFormValues(form.getValues(), false), {
      sampleInput: trimmedSample,
    });
  };

  const handlePresetsChange = (nextPresets: GatewayGuardrailPreset[]) => {
    form.setValue("presets", nextPresets, {
      shouldValidate: true,
      shouldDirty: true,
    });
  };

  const handleDecisionModelSelect = (
    nextConnectionId: string,
    nextModel: string,
  ) => {
    form.setValue("externalConfig.connectionId", nextConnectionId, {
      shouldValidate: true,
      shouldDirty: true,
    });
    form.setValue("externalConfig.model", nextModel, {
      shouldValidate: true,
      shouldDirty: true,
    });
  };

  const handleSecretPrefixesChange = (nextPrefixes: string[]) => {
    form.setValue("secretPrefixes", nextPrefixes, {
      shouldValidate: true,
      shouldDirty: true,
    });
    form.trigger("presets").catch(() => undefined);
  };

  const limitFeedbackReason = getLimitFeedbackReason(errorMessage);
  const handleBannerContactSupport = () => {
    if (limitFeedbackReason) onContactSupport?.(limitFeedbackReason);
  };
  const handleRuleSizeContactSupport = () => {
    onContactSupport?.("rule_size");
  };
  const showBannerDocsLink = isExternalGuardrailAlternativeError(errorMessage);
  const bannerActions: BannerAction[] = [
    ...(limitFeedbackReason && onContactSupport
      ? [
          {
            text: "Share feedback with support",
            icon: LifeBuoy,
            onClick: handleBannerContactSupport,
          },
        ]
      : []),
    ...(showBannerDocsLink
      ? [
          {
            text: "Guardrails docs",
            href: GATEWAY_GUARDRAILS_DOCS_URL,
          },
        ]
      : []),
  ];

  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto border-t text-sm leading-relaxed md:flex-row md:overflow-hidden">
        <div className="flex min-w-0 flex-1 flex-col p-5 md:overflow-y-auto">
          {externalTemplate ? (
            <p className="text-muted-foreground mb-4 text-xs leading-relaxed">
              {externalTemplate.description}{" "}
              <TextLink
                path={externalTemplate.docsHref}
                value={externalTemplate.docsLabel}
                icon={SquareArrowOutUpRight}
                external
              />
            </p>
          ) : null}
          <Form
            id={formId}
            density="compact"
            actions={[]}
            onSubmit={form.handleSubmit(handleValidSubmit)}
          >
            {templateNotice ? (
              <Banner variant="info">{templateNotice}</Banner>
            ) : null}
            <FormField control={form.control} name="name" label="Name">
              {({ id, inputDescribedById, error, ...field }) => (
                <Input
                  {...field}
                  id={id}
                  aria-describedby={inputDescribedById}
                  aria-invalid={Boolean(error)}
                  error={Boolean(error)}
                  placeholder={
                    isExternal ? "e.g. Content safety" : "e.g. Block SSNs"
                  }
                />
              )}
            </FormField>

            <TemplateRuleFields
              templateKind={templateKind}
              control={form.control}
              availablePresets={availablePresets}
              selectedPresets={selectedPresets}
              secretPrefixes={secretPrefixes}
              containsEntryCount={containsEntryCount}
              containsWordsErrorMessage={containsWordsServerError}
              containsWordsErrorCode={containsWordsServerErrorCode}
              customRegexLength={customRegex.length}
              customRegexErrorMessage={customRegexServerError}
              customRegexErrorCode={customRegexServerErrorCode}
              selectedAction={selectedAction}
              isEditMode={isEditMode}
              hasSavedApiKey={hasSavedApiKey}
              initialBedrockAuthMethod={initialBedrockAuthMethod}
              bedrockRoleAuth={bedrockRoleAuth}
              onAfterBedrockAuthMethodChange={handleBedrockAuthMethodChange}
              decisionModelConnections={decisionModelConnections}
              gatewayModelsHref={gatewayModelsHref}
              onDecisionModelSelect={handleDecisionModelSelect}
              presetErrorMessage={
                form.formState.errors.presets?.message ??
                form.formState.errors.secretPrefixes?.message
              }
              onPresetsChange={handlePresetsChange}
              onSecretPrefixesChange={handleSecretPrefixesChange}
              onContainsTextChange={handleContainsTextChange}
              onCustomRegexChange={handleCustomRegexChange}
              onContactSupport={
                onContactSupport ? handleRuleSizeContactSupport : undefined
              }
            />

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <CustomTooltip
                content={
                  <span>
                    {GATEWAY_GUARDRAIL_ACTION_DESCRIPTIONS[selectedAction]}
                  </span>
                }
              >
                {({ getTriggerProps }) => (
                  <FormField
                    control={form.control}
                    name="action"
                    label="On match"
                    registerLabelTooltip={getTriggerProps}
                  >
                    {({
                      id,
                      inputDescribedById,
                      error,
                      value,
                      onChange,
                      onBlur,
                    }) => (
                      <SelectInput
                        id={id}
                        aria-describedby={inputDescribedById}
                        aria-invalid={Boolean(error)}
                        error={Boolean(error)}
                        placeholder="Select action"
                        value={value}
                        onValueChange={(nextValue) => {
                          onChange(nextValue);
                          const currentScope = form.getValues("scope");
                          const nextScope = resolveSupportedGuardrailScope(
                            nextValue,
                            currentScope,
                          );
                          if (nextScope !== currentScope) {
                            form.setValue("scope", nextScope, {
                              shouldValidate: true,
                            });
                          }
                          if (capabilities.supportsRedactionLabel) {
                            form
                              .trigger("redactionLabel")
                              .catch(() => undefined);
                          }
                        }}
                        onBlur={onBlur}
                        options={capabilities.actions.map(toActionOption)}
                      />
                    )}
                  </FormField>
                )}
              </CustomTooltip>

              <CustomTooltip
                content={
                  <span>
                    {GATEWAY_GUARDRAIL_SCOPE_DESCRIPTIONS[selectedScope]}
                  </span>
                }
              >
                {({ getTriggerProps }) => (
                  <FormField
                    control={form.control}
                    name="scope"
                    label="Runs on"
                    registerLabelTooltip={getTriggerProps}
                  >
                    {({
                      id,
                      inputDescribedById,
                      error,
                      value,
                      onChange,
                      onBlur,
                    }) => (
                      <SelectInput
                        id={id}
                        aria-describedby={inputDescribedById}
                        aria-invalid={Boolean(error)}
                        error={Boolean(error)}
                        placeholder="Select scope"
                        value={value}
                        onValueChange={onChange}
                        onBlur={onBlur}
                        options={
                          supportsEntireInputScope(selectedAction)
                            ? SCOPE_OPTIONS_ALL
                            : SCOPE_OPTIONS_BLOCK
                        }
                      />
                    )}
                  </FormField>
                )}
              </CustomTooltip>
            </div>

            {checksOutput ? (
              <Banner variant="info">
                Streaming is turned off when checking output.
              </Banner>
            ) : null}

            {capabilities.supportsRedactionLabel &&
            selectedAction === "REDACT" ? (
              <CustomTooltip
                content={
                  <span>Matched spans are replaced with this label.</span>
                }
              >
                {({ getTriggerProps }) => (
                  <FormField
                    control={form.control}
                    name="redactionLabel"
                    label="Replacement label"
                    registerLabelTooltip={getTriggerProps}
                  >
                    {({ id, inputDescribedById, error, ...field }) => (
                      <Input
                        {...field}
                        id={id}
                        aria-describedby={inputDescribedById}
                        aria-invalid={Boolean(error)}
                        error={Boolean(error)}
                        placeholder="e.g. [REDACTED] or [PHONE]"
                      />
                    )}
                  </FormField>
                )}
              </CustomTooltip>
            ) : null}

            <FormField control={form.control} name="targets" label="Applies to">
              {({ id, inputDescribedById, error, value, onChange }) => (
                <GatewayGuardrailTargetsInput
                  id={id}
                  describedById={inputDescribedById}
                  value={value}
                  onChange={onChange}
                  picker={targetPicker}
                  error={Boolean(error)}
                />
              )}
            </FormField>

            {errorMessage !== null ? (
              <Banner
                variant="error"
                title="Guardrail could not be saved"
                actions={bannerActions.length > 0 ? bannerActions : undefined}
              >
                {errorMessage}
              </Banner>
            ) : null}
          </Form>
        </div>

        {!isExternal || templateKind === "decision_model" ? (
          <GuardrailTestAside
            templateKind={templateKind}
            usesGatewayPreview={isCustomRegex || isContains}
            testText={testText}
            onTestTextChange={handleTestTextChange}
            selectedAction={selectedAction}
            canTestExternal={canTestExternal}
            isTesting={isTesting}
            decisionModelTestOutcome={decisionModelTestOutcome}
            onTestDecisionModel={handleTestDecisionModel}
            selectedPresets={selectedPresets}
            secretPrefixes={secretPrefixes}
            gatewayMatches={
              isContains ? containsWordsMatches : customRegexMatches
            }
            gatewayMatchesTruncated={
              isContains ? containsWordsTruncated : customRegexTruncated
            }
          />
        ) : null}
      </div>

      <footer className="bg-modal flex shrink-0 flex-col-reverse gap-2 rounded-b-lg border-t px-5 py-3.5 sm:flex-row sm:justify-end">
        {externalTest && templateKind !== "decision_model" ? (
          <ExternalTestFooterControls
            externalTest={externalTest}
            isTesting={isTesting}
            canTestExternal={canTestExternal}
            isBusy={isBusy}
            onTestExternal={handleTestExternal}
          />
        ) : null}
        <Button
          type="submit"
          form={formId}
          variant="primary"
          text={submitLabel}
          loading={isSubmitting}
          disabled={
            !form.formState.isValid ||
            Boolean(containsWordsServerError) ||
            Boolean(customRegexServerError) ||
            isBusy
          }
        />
      </footer>
    </>
  );
}

type TemplateRuleFieldsProps = {
  templateKind: GatewayGuardrailTemplateKind;
  control: Control<GuardrailFormSchemaValues>;
  availablePresets: readonly GatewayGuardrailPreset[];
  selectedPresets: readonly GatewayGuardrailPreset[];
  secretPrefixes: readonly string[];
  containsEntryCount: number;
  containsWordsErrorMessage?: string;
  containsWordsErrorCode?: string;
  customRegexLength: number;
  customRegexErrorMessage?: string;
  customRegexErrorCode?: string;
  selectedAction: GatewayGuardrailUiAction;
  isEditMode: boolean;
  hasSavedApiKey: boolean;
  initialBedrockAuthMethod: GatewayBedrockAuthMethod;
  bedrockRoleAuth?: GatewayBedrockRoleAuthState;
  onAfterBedrockAuthMethodChange: () => void;
  decisionModelConnections?: GatewayDecisionModelConnectionsState;
  gatewayModelsHref?: string;
  onDecisionModelSelect: (connectionId: string, model: string) => void;
  presetErrorMessage?: string;
  onPresetsChange: (presets: GatewayGuardrailPreset[]) => void;
  onSecretPrefixesChange: (prefixes: string[]) => void;
  onContainsTextChange: (text: string) => void;
  onCustomRegexChange: (pattern: string) => void;
  onContactSupport?: () => void;
};

function TemplateRuleFields({
  templateKind,
  control,
  availablePresets,
  selectedPresets,
  secretPrefixes,
  containsEntryCount,
  containsWordsErrorMessage,
  containsWordsErrorCode,
  customRegexLength,
  customRegexErrorMessage,
  customRegexErrorCode,
  selectedAction,
  isEditMode,
  hasSavedApiKey,
  initialBedrockAuthMethod,
  bedrockRoleAuth,
  onAfterBedrockAuthMethodChange,
  decisionModelConnections,
  gatewayModelsHref,
  onDecisionModelSelect,
  presetErrorMessage,
  onPresetsChange,
  onSecretPrefixesChange,
  onContainsTextChange,
  onCustomRegexChange,
  onContactSupport,
}: TemplateRuleFieldsProps) {
  if (templateKind === "bedrock") {
    return (
      <BedrockGuardrailFields
        control={control}
        hasSavedApiKey={
          hasSavedApiKey && initialBedrockAuthMethod === "api_key"
        }
        usesSavedIamRole={
          hasSavedApiKey && initialBedrockAuthMethod === "iam_role"
        }
        roleAuth={bedrockRoleAuth}
        onAfterAuthMethodChange={onAfterBedrockAuthMethodChange}
      />
    );
  }
  if (templateKind === "openai_moderation") {
    return (
      <OpenAiModerationGuardrailFields
        control={control}
        hasSavedApiKey={hasSavedApiKey}
      />
    );
  }
  if (templateKind === "lakera") {
    return (
      <LakeraGuardrailFields
        control={control}
        hasSavedApiKey={hasSavedApiKey}
      />
    );
  }
  if (templateKind === "decision_model") {
    return (
      <DecisionModelGuardrailFields
        control={control}
        action={selectedAction}
        isEditMode={isEditMode}
        connections={decisionModelConnections?.connections}
        isLoadingConnections={decisionModelConnections?.isLoading ?? false}
        modelsHref={gatewayModelsHref}
        onModelSelect={onDecisionModelSelect}
      />
    );
  }
  if (templateKind === "contains") {
    return (
      <Controller
        control={control}
        name="containsText"
        render={({ field, fieldState }) => (
          <ContainsWordListField
            value={field.value}
            onChange={(nextValue) => {
              field.onChange(nextValue);
              onContainsTextChange(nextValue);
            }}
            onBlur={field.onBlur}
            entryCount={containsEntryCount}
            errorMessage={
              fieldState.error?.message ?? containsWordsErrorMessage
            }
            errorCode={
              fieldState.error?.message ? undefined : containsWordsErrorCode
            }
            onContactSupport={onContactSupport}
          />
        )}
      />
    );
  }
  if (templateKind === "custom_regex") {
    return (
      <Controller
        control={control}
        name="customRegex"
        render={({ field, fieldState }) => (
          <CustomRegexField
            value={field.value}
            onChange={(nextValue) => {
              field.onChange(nextValue);
              onCustomRegexChange(nextValue);
            }}
            onBlur={field.onBlur}
            charCount={customRegexLength}
            errorMessage={fieldState.error?.message ?? customRegexErrorMessage}
            errorCode={
              fieldState.error?.message ? undefined : customRegexErrorCode
            }
            onContactSupport={onContactSupport}
          />
        )}
      />
    );
  }
  return (
    <PresetMultiSelectField
      availablePresets={availablePresets}
      selectedPresets={selectedPresets}
      secretPrefixes={templateKind === "secrets" ? secretPrefixes : []}
      allowCustomPrefixes={templateKind === "secrets"}
      onPresetsChange={onPresetsChange}
      onSecretPrefixesChange={onSecretPrefixesChange}
      errorMessage={presetErrorMessage}
    />
  );
}

const BEDROCK_GUARDRAIL_ROLE_DESCRIPTION =
  "Let the Langfuse cross-account role assume your role with this external ID, then allow the role to apply your Bedrock guardrail. The external ID belongs to this guardrail and stays the same when you change the role.";

type BedrockGuardrailFieldsProps = {
  control: Control<GuardrailFormSchemaValues>;
  hasSavedApiKey: boolean;
  usesSavedIamRole: boolean;
  roleAuth?: GatewayBedrockRoleAuthState;
  onAfterAuthMethodChange: () => void;
};

function BedrockGuardrailFields({
  control,
  hasSavedApiKey,
  usesSavedIamRole,
  roleAuth,
  onAfterAuthMethodChange,
}: BedrockGuardrailFieldsProps) {
  const { field: authMethodField } = useController({
    control,
    name: "bedrockAuthMethod",
  });
  const { field: roleArnField, fieldState: roleArnState } = useController({
    control,
    name: "bedrockRoleArn",
  });
  const isIamRoleDisabled =
    !(roleAuth?.isAvailable ?? false) && !usesSavedIamRole;
  const iamRoleDisabledReason = isIamRoleDisabled
    ? (roleAuth?.unavailableReason ?? null)
    : null;
  const externalId: RevealableExternalId = roleAuth?.externalId ?? {
    isSet: false,
    isLoading: false,
    value: undefined,
    reveal: () => undefined,
  };

  return (
    <>
      <CustomTooltip
        content={<span>ID or ARN of your guardrail in Amazon Bedrock.</span>}
      >
        {({ getTriggerProps }) => (
          <FormField
            control={control}
            name="externalConfig.guardrailId"
            label="Guardrail ID"
            registerLabelTooltip={getTriggerProps}
          >
            {({ id, inputDescribedById, error, value, ...field }) => (
              <Input
                {...field}
                value={typeof value === "string" ? value : ""}
                id={id}
                aria-describedby={inputDescribedById}
                aria-invalid={Boolean(error)}
                error={Boolean(error)}
                placeholder="e.g. abc123def456 or arn:aws:bedrock:..."
              />
            )}
          </FormField>
        )}
      </CustomTooltip>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <CustomTooltip
          content={
            <span>
              Published version (e.g. 1) or DRAFT for the working draft.
            </span>
          }
        >
          {({ getTriggerProps }) => (
            <FormField
              control={control}
              name="externalConfig.guardrailVersion"
              label="Version"
              registerLabelTooltip={getTriggerProps}
            >
              {({ id, inputDescribedById, error, value, ...field }) => (
                <Input
                  {...field}
                  value={typeof value === "string" ? value : ""}
                  id={id}
                  aria-describedby={inputDescribedById}
                  aria-invalid={Boolean(error)}
                  error={Boolean(error)}
                  placeholder="e.g. 1 or DRAFT"
                />
              )}
            </FormField>
          )}
        </CustomTooltip>

        <FormField
          control={control}
          name="externalConfig.region"
          label="AWS region"
        >
          {({ id, inputDescribedById, error, value, onChange, onBlur }) => (
            <RegionSelect
              id={id}
              aria-describedby={inputDescribedById}
              aria-invalid={Boolean(error)}
              error={Boolean(error)}
              groups={bedrockRegionGroups}
              value={typeof value === "string" ? value : ""}
              onChange={onChange}
              onBlur={onBlur}
            />
          )}
        </FormField>
      </div>

      <GatewayBedrockRoleFields
        authMethod={authMethodField.value}
        onAuthMethodChange={(nextMethod) => {
          authMethodField.onChange(nextMethod);
          onAfterAuthMethodChange();
        }}
        isIamRoleDisabled={isIamRoleDisabled}
        iamRoleDisabledReason={iamRoleDisabledReason}
        roleArn={roleArnField.value}
        roleArnError={roleArnState.error?.message ?? null}
        onRoleArnChange={roleArnField.onChange}
        onRoleArnBlur={roleArnField.onBlur}
        crossAccountRoleArn={roleAuth?.crossAccountRoleArn ?? null}
        externalId={externalId}
        permissionPolicy={GATEWAY_BEDROCK_GUARDRAIL_ROLE_PERMISSION_POLICY}
        setupDescription={BEDROCK_GUARDRAIL_ROLE_DESCRIPTION}
      >
        <ExternalApiKeyField
          control={control}
          hasSavedApiKey={hasSavedApiKey}
          tooltip={{
            docsHref:
              "https://docs.aws.amazon.com/bedrock/latest/userguide/api-keys.html",
            docsLabel: "Amazon Bedrock API keys",
            note: "Needs the bedrock:ApplyGuardrail permission in the selected region.",
          }}
        />
      </GatewayBedrockRoleFields>
    </>
  );
}

type OpenAiModerationGuardrailFieldsProps = {
  control: Control<GuardrailFormSchemaValues>;
  hasSavedApiKey: boolean;
};

function OpenAiModerationGuardrailFields({
  control,
  hasSavedApiKey,
}: OpenAiModerationGuardrailFieldsProps) {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <CustomTooltip
        content={
          <span>
            EU requires an OpenAI project with EU data residency enabled.
          </span>
        }
      >
        {({ getTriggerProps }) => (
          <FormField
            control={control}
            name="externalConfig.region"
            label="Region"
            registerLabelTooltip={getTriggerProps}
          >
            {({ id, inputDescribedById, error, value, onChange, onBlur }) => (
              <SelectInput
                id={id}
                aria-describedby={inputDescribedById}
                aria-invalid={Boolean(error)}
                error={Boolean(error)}
                placeholder="Select region"
                value={value}
                onValueChange={onChange}
                onBlur={onBlur}
                options={OPENAI_MODERATION_REGION_OPTIONS}
              />
            )}
          </FormField>
        )}
      </CustomTooltip>

      <ExternalApiKeyField
        control={control}
        hasSavedApiKey={hasSavedApiKey}
        tooltip={{
          docsHref: "https://platform.openai.com/api-keys",
          docsLabel: "OpenAI API keys",
          note: "Use a key from the project matching the region.",
        }}
      />
    </div>
  );
}

type LakeraGuardrailFieldsProps = {
  control: Control<GuardrailFormSchemaValues>;
  hasSavedApiKey: boolean;
};

function LakeraGuardrailFields({
  control,
  hasSavedApiKey,
}: LakeraGuardrailFieldsProps) {
  return (
    <>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <CustomTooltip
          content={
            <span>Where Lakera processes requests for this guardrail.</span>
          }
        >
          {({ getTriggerProps }) => (
            <FormField
              control={control}
              name="externalConfig.region"
              label="Region"
              registerLabelTooltip={getTriggerProps}
            >
              {({ id, inputDescribedById, error, value, onChange, onBlur }) => (
                <SelectInput
                  id={id}
                  aria-describedby={inputDescribedById}
                  aria-invalid={Boolean(error)}
                  error={Boolean(error)}
                  placeholder="Select region"
                  value={value}
                  onValueChange={onChange}
                  onBlur={onBlur}
                  options={LAKERA_REGION_OPTIONS}
                />
              )}
            </FormField>
          )}
        </CustomTooltip>

        <CustomTooltip
          content={
            <span>
              Project whose policy screens requests. Leave blank to use the
              Lakera default policy.
            </span>
          }
        >
          {({ getTriggerProps }) => (
            <FormField
              control={control}
              name="externalConfig.projectId"
              label="Project ID"
              registerLabelTooltip={getTriggerProps}
            >
              {({ id, inputDescribedById, error, value, ...field }) => (
                <Input
                  {...field}
                  value={typeof value === "string" ? value : ""}
                  id={id}
                  aria-describedby={inputDescribedById}
                  aria-invalid={Boolean(error)}
                  error={Boolean(error)}
                  placeholder="Optional"
                />
              )}
            </FormField>
          )}
        </CustomTooltip>
      </div>

      <ExternalApiKeyField
        control={control}
        hasSavedApiKey={hasSavedApiKey}
        tooltip={{
          docsHref: "https://docs.lakera.ai/docs/api",
          docsLabel: "Lakera API keys",
          note: "Create one in the API access section of the Lakera dashboard. Requests over your plan's size limit (8k tokens on Community) fail closed.",
        }}
      />
    </>
  );
}

type ExternalApiKeyFieldProps = {
  control: Control<GuardrailFormSchemaValues>;
  hasSavedApiKey: boolean;
  /** Where to get the key, and what it needs or limits. */
  tooltip: { docsHref: string; docsLabel: string; note: string };
};

function ExternalApiKeyField({
  control,
  hasSavedApiKey,
  tooltip,
}: ExternalApiKeyFieldProps) {
  return (
    <CustomTooltip
      content={
        <span>
          Use{" "}
          <TextLink
            path={tooltip.docsHref}
            value={tooltip.docsLabel}
            icon={SquareArrowOutUpRight}
            external
          />
          . {tooltip.note}
        </span>
      }
    >
      {({ getTriggerProps }) => (
        <FormField
          control={control}
          name="apiKey"
          label="API key"
          registerLabelTooltip={getTriggerProps}
        >
          {({ id, inputDescribedById, error, ...field }) => (
            <PasswordInput
              {...field}
              id={id}
              autoComplete="new-password"
              aria-describedby={inputDescribedById}
              aria-invalid={Boolean(error)}
              error={Boolean(error)}
              placeholder={
                hasSavedApiKey
                  ? "Leave blank to keep current key"
                  : "Enter API key"
              }
            />
          )}
        </FormField>
      )}
    </CustomTooltip>
  );
}

type PresetMultiSelectFieldProps = {
  availablePresets: readonly GatewayGuardrailPreset[];
  selectedPresets: readonly GatewayGuardrailPreset[];
  secretPrefixes: readonly string[];
  allowCustomPrefixes: boolean;
  onPresetsChange: (presets: GatewayGuardrailPreset[]) => void;
  onSecretPrefixesChange: (prefixes: string[]) => void;
  errorMessage?: string;
};

function PresetMultiSelectField({
  availablePresets,
  selectedPresets,
  secretPrefixes,
  allowCustomPrefixes,
  onPresetsChange,
  onSecretPrefixesChange,
  errorMessage,
}: PresetMultiSelectFieldProps) {
  const inputId = useId();
  const errorId = useId();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const trimmed = query.trim();

  const selectedItems = useMemo<MultiSelectTagOption<string>[]>(
    () => [
      ...selectedPresets.map((preset) => ({
        value: `${PRESET_VALUE_PREFIX}${preset}`,
        label: GATEWAY_GUARDRAIL_PRESET_LABELS[preset],
      })),
      ...(allowCustomPrefixes
        ? secretPrefixes.map((prefix) => ({
            value: `${CUSTOM_PREFIX_VALUE_PREFIX}${prefix}`,
            label: prefix,
            secondaryLabel: "Custom prefix",
          }))
        : []),
    ],
    [allowCustomPrefixes, secretPrefixes, selectedPresets],
  );

  const options = useMemo<MultiSelectTagOption<string>[]>(() => {
    const needle = trimmed.toLowerCase();

    const presetOptions: MultiSelectTagOption<string>[] = availablePresets
      .filter((preset) => {
        if (!needle) return true;
        const label = GATEWAY_GUARDRAIL_PRESET_LABELS[preset].toLowerCase();
        return label.includes(needle) || preset.toLowerCase().includes(needle);
      })
      .map((preset) => ({
        value: `${PRESET_VALUE_PREFIX}${preset}`,
        label: GATEWAY_GUARDRAIL_PRESET_LABELS[preset],
      }));

    const customPrefixOptions: MultiSelectTagOption<string>[] =
      allowCustomPrefixes
        ? secretPrefixes
            .filter(
              (prefix) => !needle || prefix.toLowerCase().includes(needle),
            )
            .map((prefix) => ({
              value: `${CUSTOM_PREFIX_VALUE_PREFIX}${prefix}`,
              label: prefix,
              secondaryLabel: "Custom prefix",
            }))
        : [];

    const baseOptions = [...presetOptions, ...customPrefixOptions];

    if (!allowCustomPrefixes || !trimmed || secretPrefixes.includes(trimmed)) {
      return baseOptions;
    }

    if (secretPrefixes.length >= GATEWAY_GUARDRAIL_MAX_SECRET_PREFIXES) {
      return [
        ...baseOptions,
        {
          value: `${ADD_PREFIX_VALUE_PREFIX}limit`,
          label: `Add custom prefix`,
          secondaryLabel: `Max ${GATEWAY_GUARDRAIL_MAX_SECRET_PREFIXES} reached`,
          disabled: true,
        },
      ];
    }

    const prefixError = validateSecretPrefix(trimmed);
    if (prefixError) {
      return [
        ...baseOptions,
        {
          value: `${ADD_PREFIX_VALUE_PREFIX}invalid`,
          label: `Add custom prefix`,
          secondaryLabel: prefixError,
          disabled: true,
        },
      ];
    }

    return [
      ...baseOptions,
      {
        value: `${ADD_PREFIX_VALUE_PREFIX}${trimmed}`,
        label: `+ Add custom prefix`,
        secondaryLabel: trimmed,
      },
    ];
  }, [allowCustomPrefixes, availablePresets, secretPrefixes, trimmed]);

  const handleValueChange = (nextItems: MultiSelectTagOption<string>[]) => {
    const nextPresets: GatewayGuardrailPreset[] = [];
    const nextPrefixes: string[] = [];
    let addedCustomPrefix = false;

    for (const item of nextItems) {
      if (item.value.startsWith(PRESET_VALUE_PREFIX)) {
        const preset = item.value.slice(
          PRESET_VALUE_PREFIX.length,
        ) as GatewayGuardrailPreset;
        nextPresets.push(preset);
      } else if (item.value.startsWith(CUSTOM_PREFIX_VALUE_PREFIX)) {
        const prefix = item.value.slice(CUSTOM_PREFIX_VALUE_PREFIX.length);
        if (!nextPrefixes.includes(prefix)) nextPrefixes.push(prefix);
      } else if (item.value.startsWith(ADD_PREFIX_VALUE_PREFIX)) {
        const prefix = item.value.slice(ADD_PREFIX_VALUE_PREFIX.length);
        if (
          !nextPrefixes.includes(prefix) &&
          nextPrefixes.length < GATEWAY_GUARDRAIL_MAX_SECRET_PREFIXES
        ) {
          nextPrefixes.push(prefix);
          addedCustomPrefix = true;
        }
      }
    }

    if (addedCustomPrefix) setQuery("");
    onPresetsChange(nextPresets);
    if (allowCustomPrefixes) onSecretPrefixesChange(nextPrefixes);
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-1.5">
        <label htmlFor={inputId} className="text-sm leading-none font-bold">
          Detect
        </label>
        {allowCustomPrefixes ? (
          <CustomTooltip
            content={
              <span>
                Search known secrets or type to add up to{" "}
                {GATEWAY_GUARDRAIL_MAX_SECRET_PREFIXES} custom prefixes.
              </span>
            }
          >
            {({ getTriggerProps }) => (
              <IconButton
                {...getTriggerProps()}
                icon={Info}
                label="About Detect"
                size="xs"
                variant="toolbar"
              />
            )}
          </CustomTooltip>
        ) : null}
      </div>
      <div className="flex flex-col gap-1">
        <ControlledMultiSelectTagInput
          openState={{ open, onOpenChange: setOpen }}
          id={inputId}
          aria-label="Detect"
          aria-describedby={errorMessage ? errorId : undefined}
          aria-invalid={Boolean(errorMessage)}
          value={selectedItems}
          options={options}
          onValueChange={handleValueChange}
          placeholder={
            allowCustomPrefixes
              ? "Select secrets or add prefixes"
              : "Select patterns"
          }
          search={{
            placeholder: allowCustomPrefixes
              ? "Search secrets or type a custom prefix…"
              : "Search patterns…",
            value: query,
            onValueChange: setQuery,
          }}
          selectAllLabel={trimmed ? undefined : "Select all"}
          emptyMessage={
            allowCustomPrefixes
              ? "Type 3-32 ASCII characters to add a custom prefix."
              : "No matching patterns."
          }
          error={Boolean(errorMessage)}
        />
        {errorMessage ? (
          <p id={errorId} className="text-destructive text-sm">
            {errorMessage}
          </p>
        ) : null}
      </div>
    </div>
  );
}

const REGEX_DOCS_LINK_ERROR_CODES = new Set([
  "unsupported_lookaround",
  "unsupported_backreference",
  "unicode_not_allowed",
  "size_limit_exceeded",
]);

type ContainsWordListFieldProps = {
  value: string;
  onChange: (value: string) => void;
  onBlur: () => void;
  entryCount: number;
  errorMessage?: string;
  errorCode?: string;
  onContactSupport?: () => void;
};

function ContainsWordListField({
  value,
  onChange,
  onBlur,
  entryCount,
  errorMessage,
  errorCode,
  onContactSupport,
}: ContainsWordListFieldProps) {
  const inputId = useId();
  const handleChange = (event: ChangeEvent<HTMLTextAreaElement>) => {
    onChange(event.target.value);
  };
  const showSupportLink =
    Boolean(onContactSupport) &&
    (errorCode === "size_limit_exceeded" ||
      errorMessage === GATEWAY_GUARDRAIL_RULE_SIZE_LIMIT_ERROR_MESSAGE);
  const showDocsLink =
    (errorCode !== undefined && REGEX_DOCS_LINK_ERROR_CODES.has(errorCode)) ||
    isExternalGuardrailAlternativeError(errorMessage ?? null);

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <label htmlFor={inputId} className="text-sm leading-none font-bold">
            Words or phrases
          </label>
          <CustomTooltip
            content={
              <span>
                One word or phrase per line (up to{" "}
                {GATEWAY_GUARDRAIL_MAX_CONTAINS_WORD_LENGTH} chars each).
                Matches case-insensitively using ASCII word boundaries —
                non-Latin words (such as Cyrillic, Greek, or CJK) may match
                inside longer words.
              </span>
            }
          >
            {({ getTriggerProps }) => (
              <IconButton
                {...getTriggerProps()}
                icon={Info}
                label="About Words or phrases"
                size="xs"
                variant="toolbar"
              />
            )}
          </CustomTooltip>
        </div>
        <span className="text-muted-foreground text-xs">
          {entryCount} / {GATEWAY_GUARDRAIL_MAX_CONTAINS_WORDS}
        </span>
      </div>
      <textarea
        id={inputId}
        rows={4}
        value={value}
        onChange={handleChange}
        onBlur={onBlur}
        spellCheck={false}
        placeholder={"confidential\ninternal only\ndo not share"}
        aria-invalid={Boolean(errorMessage)}
        className={cn(
          "ph-no-capture bg-background border-input placeholder:text-muted-foreground focus-visible:ring-ring min-h-24 w-full resize-y rounded-md border p-3 font-mono text-sm outline-hidden focus-visible:ring-2 focus-visible:ring-offset-2",
          errorMessage &&
            "border-destructive focus-visible:ring-destructive/40 focus-visible:ring-offset-0",
        )}
      />
      {errorMessage ? (
        <CustomRegexFieldError
          errorMessage={errorMessage}
          showDocsLink={showDocsLink}
          showSupportLink={showSupportLink}
          onContactSupport={onContactSupport}
        />
      ) : null}
    </div>
  );
}

function getLimitFeedbackReason(
  errorMessage: string | null,
): GatewayGuardrailsLimitFeedbackReason | null {
  switch (errorMessage) {
    case GATEWAY_GUARDRAIL_LIMIT_ERROR_MESSAGE:
      return "count";
    case GATEWAY_GUARDRAIL_RULE_SIZE_LIMIT_ERROR_MESSAGE:
      return "rule_size";
    case GATEWAY_GUARDRAIL_ORG_SIZE_LIMIT_ERROR_MESSAGE:
      return "org_size";
    default:
      return null;
  }
}

/** Form values of an external config: the template's defaults, overlaid with `config`. */
function toExternalConfigFormValues(
  templateKind: GatewayGuardrailTemplateKind,
  config: GatewayExternalGuardrailConfig | undefined,
): Record<string, unknown> {
  const template = GATEWAY_GUARDRAIL_TEMPLATES.find(
    (candidate) => candidate.id === templateKind,
  );
  const values: Record<string, unknown> = {
    ...template?.external?.defaultConfig,
  };
  for (const [key, value] of Object.entries(config ?? {})) {
    if (key !== "roleArn" && value !== undefined) values[key] = value;
  }
  if (template?.guardrailType === "DECISION_MODEL") {
    values.questions = toDecisionModelQuestionDrafts(values.questions);
  }
  return values;
}

function GuardrailTestAside({
  templateKind,
  usesGatewayPreview,
  testText,
  onTestTextChange,
  selectedAction,
  canTestExternal,
  isTesting,
  decisionModelTestOutcome,
  onTestDecisionModel,
  selectedPresets,
  secretPrefixes,
  gatewayMatches,
  gatewayMatchesTruncated,
}: {
  templateKind: GatewayGuardrailTemplateKind;
  usesGatewayPreview: boolean;
  testText: string;
  onTestTextChange: (value: string) => void;
  selectedAction: GatewayGuardrailUiAction;
  canTestExternal: boolean;
  isTesting: boolean;
  decisionModelTestOutcome: ExternalGuardrailTestControl["outcome"];
  onTestDecisionModel: () => void;
  selectedPresets: GatewayGuardrailPreset[];
  secretPrefixes: string[];
  gatewayMatches: Array<{ start: number; end: number }>;
  gatewayMatchesTruncated: boolean;
}) {
  if (templateKind === "decision_model") {
    return (
      <aside className="border-border flex shrink-0 flex-col border-t p-5 md:w-88 md:overflow-y-auto md:border-t-0 md:border-l lg:w-96">
        <DecisionModelGuardrailTestPanel
          value={testText}
          onChange={onTestTextChange}
          action={selectedAction}
          canRun={canTestExternal && testText.trim().length > 0}
          isPending={isTesting}
          outcome={decisionModelTestOutcome}
          onRunTest={onTestDecisionModel}
        />
      </aside>
    );
  }

  return (
    <aside className="border-border flex shrink-0 flex-col border-t p-5 md:w-88 md:overflow-y-auto md:border-t-0 md:border-l lg:w-96">
      <GatewayGuardrailTestInput
        value={testText}
        onChange={onTestTextChange}
        presets={usesGatewayPreview ? [] : selectedPresets}
        secretPrefixes={templateKind === "secrets" ? secretPrefixes : undefined}
        customMatches={usesGatewayPreview ? gatewayMatches : undefined}
        customMatchesTruncated={
          usesGatewayPreview ? gatewayMatchesTruncated : undefined
        }
        usesGatewayPreview={usesGatewayPreview}
      />
    </aside>
  );
}

function ExternalTestFooterControls({
  externalTest,
  isTesting,
  canTestExternal,
  isBusy,
  onTestExternal,
}: {
  externalTest: ExternalGuardrailTestControl;
  isTesting: boolean;
  canTestExternal: boolean;
  isBusy: boolean;
  onTestExternal: () => void;
}) {
  const hasFinishedTest =
    Boolean(externalTest.outcome) && externalTest.outcome?.status !== "pending";

  return (
    <>
      {externalTest.outcome ? (
        <ConnectionTestStatus
          status={externalTest.outcome.status}
          failure={externalTest.outcome.failure}
        />
      ) : null}
      <Button
        type="button"
        variant="secondary"
        text={hasFinishedTest ? "Test again" : "Test"}
        loading={isTesting}
        disabled={!canTestExternal || isBusy}
        onClick={onTestExternal}
      />
    </>
  );
}

function isExternalGuardrailAlternativeError(
  errorMessage: string | null,
): boolean {
  return (
    errorMessage === GATEWAY_GUARDRAIL_UNSUPPORTED_LOOKAROUND_ERROR_MESSAGE ||
    errorMessage ===
      GATEWAY_GUARDRAIL_UNSUPPORTED_BACKREFERENCE_ERROR_MESSAGE ||
    errorMessage === GATEWAY_GUARDRAIL_UNICODE_NOT_ALLOWED_ERROR_MESSAGE ||
    errorMessage === GATEWAY_GUARDRAIL_RULE_SIZE_LIMIT_ERROR_MESSAGE ||
    errorMessage === GATEWAY_GUARDRAIL_ORG_SIZE_LIMIT_ERROR_MESSAGE
  );
}

type CustomRegexFieldProps = {
  value: string;
  onChange: (value: string) => void;
  onBlur: () => void;
  charCount: number;
  errorMessage?: string;
  errorCode?: string;
  onContactSupport?: () => void;
};

function CustomRegexField({
  value,
  onChange,
  onBlur,
  charCount,
  errorMessage,
  errorCode,
  onContactSupport,
}: CustomRegexFieldProps) {
  const inputId = useId();
  const handleChange = (event: ChangeEvent<HTMLTextAreaElement>) => {
    onChange(event.target.value);
  };
  const showSupportLink =
    Boolean(onContactSupport) &&
    (errorCode === "size_limit_exceeded" ||
      errorMessage === GATEWAY_GUARDRAIL_RULE_SIZE_LIMIT_ERROR_MESSAGE);
  const showDocsLink =
    (errorCode !== undefined && REGEX_DOCS_LINK_ERROR_CODES.has(errorCode)) ||
    isExternalGuardrailAlternativeError(errorMessage ?? null);

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <label htmlFor={inputId} className="text-sm leading-none font-bold">
            Regular expression
          </label>
          <CustomTooltip
            content={
              <span>
                Rust regex syntax in ASCII mode (up to{" "}
                {GATEWAY_GUARDRAIL_MAX_CUSTOM_REGEX_LENGTH} chars). Look-around,
                backreferences, and Unicode classes (\p{"{..}"}) are not
                supported.
              </span>
            }
          >
            {({ getTriggerProps }) => (
              <IconButton
                {...getTriggerProps()}
                icon={Info}
                label="About Regular expression"
                size="xs"
                variant="toolbar"
              />
            )}
          </CustomTooltip>
        </div>
        <span className="text-muted-foreground text-xs tabular-nums">
          {charCount} / {GATEWAY_GUARDRAIL_MAX_CUSTOM_REGEX_LENGTH}
        </span>
      </div>
      <textarea
        id={inputId}
        rows={3}
        value={value}
        onChange={handleChange}
        onBlur={onBlur}
        spellCheck={false}
        placeholder={String.raw`e.g. \bORD-\d{6}\b`}
        aria-invalid={Boolean(errorMessage)}
        className={cn(
          "ph-no-capture bg-background border-input placeholder:text-muted-foreground focus-visible:ring-ring min-h-20 w-full resize-y rounded-md border p-3 font-mono text-sm outline-hidden focus-visible:ring-2 focus-visible:ring-offset-2",
          errorMessage &&
            "border-destructive focus-visible:ring-destructive/40 focus-visible:ring-offset-0",
        )}
      />
      {errorMessage ? (
        <CustomRegexFieldError
          errorMessage={errorMessage}
          showDocsLink={showDocsLink}
          showSupportLink={showSupportLink}
          onContactSupport={onContactSupport}
        />
      ) : null}
    </div>
  );
}

function CustomRegexFieldError({
  errorMessage,
  showDocsLink,
  showSupportLink,
  onContactSupport,
}: {
  errorMessage: string;
  showDocsLink: boolean;
  showSupportLink: boolean;
  onContactSupport?: () => void;
}) {
  return (
    <div className="flex flex-col gap-1">
      <p className="text-destructive text-sm">{errorMessage}</p>
      {(showDocsLink || showSupportLink) && (
        <div className="flex flex-wrap items-center gap-3">
          {showDocsLink && (
            <Button
              variant="text"
              size="sm"
              text="Read docs"
              href={GATEWAY_GUARDRAILS_DOCS_URL}
            />
          )}
          {showSupportLink && (
            <Button
              variant="text"
              size="sm"
              text="Contact support"
              onClick={onContactSupport}
            />
          )}
        </div>
      )}
    </div>
  );
}
