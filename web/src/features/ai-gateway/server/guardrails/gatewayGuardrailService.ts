import {
  compile_contains_words as compileContainsWordsRule,
  preview as previewRegexRule,
  validate as validateRegexRules,
  type ValidationError,
} from "@langfuse/ai-gateway-guardrail-rules";
import {
  InvalidRequestError,
  LangfuseConflictError,
  LangfuseNotFoundError,
  parseBedrockIamRole,
} from "@langfuse/shared";
import { decrypt, encrypt } from "@langfuse/shared/encryption";
import { Prisma, Role, type PrismaClient } from "@langfuse/shared/src/db";
import { MAX_TIME_SERIES_BREAKDOWN_VALUES } from "@langfuse/shared/query";
import { organizationRoleAccessRights } from "@langfuse/shared/rbac";
import {
  decryptAndParseExtraHeaders,
  getGatewayGuardrailFlaggedCountsFromEvents,
  getGatewayGuardrailFlaggedTimeSeriesFromEvents,
  logger,
  type GatewayGuardrailTimeBucket,
} from "@langfuse/shared/src/server";

import { auditLog } from "@/src/features/audit-logs/auditLog";
import {
  GATEWAY_DECISION_MODEL_MAX_ORG_BYTES,
  GATEWAY_DECISION_MODEL_ORG_SIZE_LIMIT_ERROR_MESSAGE,
  GATEWAY_GUARDRAIL_DEFAULT_REDACTION_LABEL,
  GATEWAY_GUARDRAIL_FLAGGED_WINDOW_DAYS,
  GATEWAY_GUARDRAIL_LIMIT_ERROR_MESSAGE,
  GATEWAY_GUARDRAIL_MAX_BULK_DELETE,
  GATEWAY_GUARDRAIL_MAX_CONTAINS_WORD_LENGTH,
  GATEWAY_GUARDRAIL_MAX_CONTAINS_WORDS,
  GATEWAY_GUARDRAIL_MAX_ORG_BYTES,
  GATEWAY_GUARDRAIL_MAX_PER_ORGANIZATION,
  GATEWAY_GUARDRAIL_MAX_RULE_BYTES,
  GATEWAY_GUARDRAIL_ORG_SIZE_LIMIT_ERROR_MESSAGE,
  GATEWAY_GUARDRAIL_PREVIEW_TEXT_MAX_LENGTH,
  GATEWAY_GUARDRAIL_RULE_SIZE_LIMIT_ERROR_MESSAGE,
  GATEWAY_GUARDRAIL_SECRET_BODY_MIN_LENGTH,
  GATEWAY_GUARDRAIL_SECRET_PREFIX_MAX_LENGTH,
  GATEWAY_GUARDRAIL_SECRET_PREFIX_MIN_LENGTH,
  GATEWAY_GUARDRAIL_UNICODE_NOT_ALLOWED_ERROR_MESSAGE,
  GATEWAY_GUARDRAIL_UNSUPPORTED_BACKREFERENCE_ERROR_MESSAGE,
  GATEWAY_GUARDRAIL_UNSUPPORTED_LOOKAROUND_ERROR_MESSAGE,
} from "@/src/features/ai-gateway/constants/gatewayGuardrails";
import { isGatewayModelAllowed } from "@/src/features/ai-gateway/fns/isGatewayModelAllowed";
import { toGatewayAllowedModelsSet } from "@/src/features/ai-gateway/fns/toGatewayAllowedModelsSet";
import { GatewayConfigService } from "@/src/features/ai-gateway/server/config/gatewayConfigService";
import {
  GatewayGuardrailRepository,
  type GatewayGuardrailRecord,
} from "@/src/features/ai-gateway/server/guardrails/gatewayGuardrailRepository";
import {
  EXTERNAL_GUARDRAIL_PROVIDERS,
  type ResolvedGuardrailConnection,
} from "@/src/features/ai-gateway/server/guardrails/externalGuardrailProviders";
import {
  bedrockRuntimeOrigin,
  rethrowBedrockRoleValidationError,
  signGatewayBedrockRoleRequest,
} from "@/src/features/ai-gateway/server/provider/bedrock";
import { ProviderCredentialRejectedError } from "@/src/features/ai-gateway/server/provider/connection/ProviderCredentialRejectedError";
import { GatewayProviderRepository } from "@/src/features/ai-gateway/server/provider/connection/gatewayProviderRepository";
import { getGatewayFetch } from "@/src/features/ai-gateway/server/provider/getGatewayFetch";
import {
  getGatewayUpstream,
  providerSupportsApiFormat,
  type GatewayCachedGuardrailScope,
  type GatewayCachedGuardrails,
  type GatewayProviderName,
  type GatewayResolveGuardrailAction,
} from "@/src/features/ai-gateway/server/provider/registry";
import { invalidateGatewayResolveCacheForOrganization } from "@/src/features/ai-gateway/server/resolve/gatewayResolveCache";
import { GATEWAY_USER_SCOPE } from "@/src/features/ai-gateway/server/team/gatewayTeamService";
import { formatDecisionModelPredicateInstructions } from "@/src/fns/formatDecisionModelPredicateInstructions";
import {
  GATEWAY_GUARDRAIL_PRESETS,
  GATEWAY_GUARDRAIL_TYPE_CAPABILITIES,
  GatewayGuardrailCustomRegexSchema,
  GatewayGuardrailRedactionLabelSchema,
  GatewayRegexGuardrailConfigSchema,
  isExternalGuardrailType,
  isKnownGuardrailPreset,
  measureDecisionModelQuestionsBytes,
  PRINTABLE_ASCII_NO_WHITESPACE_REGEX,
  resolveSupportedGuardrailAction,
  resolveSupportedGuardrailScope,
  type DecisionModelGuardrailTestQuestionResult,
  type GatewayDecisionModelGuardrailConfig,
  type GatewayExternalGuardrailType,
  type GatewayGuardrailActionForType,
  type GatewayGuardrailAssignmentInput,
  type GatewayGuardrailPreset,
  type GatewayLakeraGuardrailConfig,
  type GatewayOpenAiModerationGuardrailConfig,
} from "@/src/features/ai-gateway/types/gatewayGuardrail";
import { assertUnreachable } from "@/src/utils/types";
import type { OrgAuthedContext } from "@/src/server/api/trpc";

const RESOLVE_GUARDRAIL_ACTION = {
  BLOCK: "block",
  LOG: "log",
  REDACT: "redact",
  ENFORCE: "enforce",
} as const satisfies Record<
  GatewayGuardrailRecord["action"],
  GatewayResolveGuardrailAction
>;

const RESOLVE_GUARDRAIL_SCOPE = {
  LAST_TURN: "last_turn",
  ENTIRE_INPUT: "entire_input",
  OUTPUT: "output",
  LAST_TURN_AND_OUTPUT: "last_turn_and_output",
  ENTIRE_INPUT_AND_OUTPUT: "entire_input_and_output",
} as const satisfies Record<
  GatewayGuardrailRecord["scope"],
  GatewayCachedGuardrailScope
>;

const GATEWAY_MEMBER_ROLES = Object.values(Role).filter((role) =>
  organizationRoleAccessRights[role].includes(GATEWAY_USER_SCOPE),
);

const DAY_MS = 24 * 60 * 60 * 1000;
const DUPLICATE_NAME_MESSAGE = "A guardrail with this name already exists";
// JS strings can hold lone UTF-16 surrogates that TextEncoder would turn into U+FFFD before WASM.
const LONE_SURROGATE_REGEX = /\p{Cs}/u;
const LONE_SURROGATE_ERROR_MESSAGE =
  "Entries cannot contain control characters or invalid Unicode characters.";

export type GatewayGuardrailDeleteTarget =
  | { type: "ids"; ids: string[] }
  | { type: "matching"; searchQuery?: string };

export type GatewayGuardrailTimeSeriesSelection =
  | { type: "ids"; ids: string[] }
  | { type: "matching"; searchQuery?: string };

export class GatewayGuardrailService {
  private readonly repository: GatewayGuardrailRepository;
  private readonly configService: GatewayConfigService;
  private readonly providerRepository: GatewayProviderRepository;

  constructor(private readonly prisma: PrismaClient) {
    this.repository = new GatewayGuardrailRepository(prisma);
    this.configService = new GatewayConfigService(prisma);
    this.providerRepository = new GatewayProviderRepository(prisma);
  }

  /** The guardrails the gateway checks for a key, in the resolve cache's shape. */
  async resolveForKey(params: {
    organizationId: string;
    apiKeyId: string;
    userId: string | null;
  }): Promise<GatewayCachedGuardrails> {
    const guardrails = await this.repository.findAssigned(params);
    const connectionIds = [
      ...new Set(
        guardrails.flatMap((guardrail) => {
          if (!isExternalGuardrailType(guardrail.type)) return [];
          const connectionId = EXTERNAL_GUARDRAIL_PROVIDERS[
            guardrail.type
          ].getConnectionId(guardrail.config);
          return connectionId ? [connectionId] : [];
        }),
      ),
    ];
    const connectionsById = new Map<string, ResolvedGuardrailConnection>();
    if (connectionIds.length > 0) {
      const connections =
        await this.providerRepository.findConnectionsWithCredentialsByIds({
          organizationId: params.organizationId,
          ids: connectionIds,
          status: "ENABLED",
        });
      for (const connection of connections) {
        connectionsById.set(connection.id, {
          id: connection.id,
          provider: connection.provider as GatewayProviderName,
          baseURL: connection.baseURL,
          config: connection.config,
          allowedModels: connection.allowedModels,
          encryptedCredential: connection.encryptedCredential,
          extraHeaders: connection.extraHeaders,
        });
      }
    }
    return guardrails.flatMap<GatewayCachedGuardrails[number]>((guardrail) => {
      const supportedAction = resolveSupportedGuardrailAction(
        guardrail.type,
        guardrail.action,
      );
      const action = RESOLVE_GUARDRAIL_ACTION[supportedAction];
      const scope =
        RESOLVE_GUARDRAIL_SCOPE[
          resolveSupportedGuardrailScope(
            supportedAction,
            guardrail.scope ?? "LAST_TURN",
          )
        ];
      switch (guardrail.type) {
        case "REGEX": {
          const config = GatewayRegexGuardrailConfigSchema.safeParse(
            guardrail.config,
          );
          const patterns = config.success
            ? compileGuardrailConfigPatterns(config.data)
            : [];
          // A guardrail with nothing to match is skipped rather than failing every request of the key.
          if (patterns.length === 0) {
            logger.error("Skipping gateway guardrail without known rules", {
              guardrailId: guardrail.id,
              organizationId: params.organizationId,
            });
            return [];
          }
          return [
            {
              id: guardrail.id,
              name: guardrail.name,
              type: "regex" as const,
              action,
              scope,
              patterns,
              ...(action === "redact"
                ? {
                    redaction_label:
                      guardrail.redactionLabel ||
                      GATEWAY_GUARDRAIL_DEFAULT_REDACTION_LABEL,
                  }
                : {}),
            },
          ];
        }
        case "BEDROCK":
        case "OPENAI_MODERATION":
        case "LAKERA": {
          const fields = EXTERNAL_GUARDRAIL_PROVIDERS[
            guardrail.type
          ].toCachedFields(guardrail.config, guardrail.externalId);
          if (!fields || !guardrail.encryptedCredential) {
            logger.error(
              "External gateway guardrail has invalid config or missing credential; failing closed",
              {
                guardrailId: guardrail.id,
                guardrailType: guardrail.type,
                organizationId: params.organizationId,
              },
            );
            return [
              {
                id: guardrail.id,
                name: guardrail.name,
                type: "fail_closed" as const,
                action,
                scope,
                patterns: [] as [],
              },
            ];
          }
          return [
            {
              id: guardrail.id,
              name: guardrail.name,
              action,
              scope,
              ...fields,
              encrypted_credential: guardrail.encryptedCredential,
            },
          ];
        }
        case "DECISION_MODEL": {
          const provider = EXTERNAL_GUARDRAIL_PROVIDERS.DECISION_MODEL;
          const connectionId = provider.getConnectionId(guardrail.config);
          const connection = connectionId
            ? connectionsById.get(connectionId)
            : undefined;
          const fields = provider.toCachedFieldsWithConnection(
            guardrail.config,
            connection,
          );
          if (!fields || !connection) {
            logger.error(
              "Decision-model gateway guardrail has invalid config or unavailable connection; failing closed",
              {
                guardrailId: guardrail.id,
                guardrailType: guardrail.type,
                organizationId: params.organizationId,
              },
            );
            return [
              {
                id: guardrail.id,
                name: guardrail.name,
                type: "fail_closed" as const,
                action,
                scope,
                patterns: [] as [],
              },
            ];
          }
          return [
            {
              id: guardrail.id,
              name: guardrail.name,
              action,
              scope,
              ...fields,
              encrypted_credential: connection.encryptedCredential,
            },
          ];
        }
        default:
          return assertUnreachable(guardrail.type);
      }
    });
  }

  async list(params: {
    organizationId: string;
    searchQuery?: string;
    page: number;
    limit: number;
    /** Only gateway managers see other members' names/emails and other users' key names. */
    viewer: { canManageGateway: boolean; userId: string };
  }) {
    const { rows, totalCount, organizationCount } =
      await this.repository.listPage(params);
    const recordingProjectId =
      rows.length > 0
        ? await this.configService.getRecordingProjectId(params.organizationId)
        : null;
    const flaggedCounts = recordingProjectId
      ? await this.readFlaggedCounts7d(
          recordingProjectId,
          params.organizationId,
          rows.map(({ id }) => id),
        )
      : null;

    return {
      totalCount,
      organizationCount,
      rows: rows.map((row) =>
        toGuardrailDto(row, flaggedCounts, params.viewer),
      ),
    };
  }

  listMatching(params: { organizationId: string; searchQuery?: string }) {
    return this.repository.listMatching(params);
  }

  /**
   * Time-series counts of flagged gateway requests. Breaks down one series per
   * guardrail when 1..MAX_TIME_SERIES_BREAKDOWN_VALUES guardrails are selected,
   * and aggregates to a single combined series otherwise.
   */
  async getFlaggedTimeSeries(params: {
    organizationId: string;
    fromTimestamp: Date;
    toTimestamp: Date;
    granularity: GatewayGuardrailTimeBucket;
    selection?: GatewayGuardrailTimeSeriesSelection;
  }) {
    const recordingProjectId = await this.configService.getRecordingProjectId(
      params.organizationId,
    );
    if (!recordingProjectId) {
      throw new InvalidRequestError("Gateway requests are not recorded");
    }

    const guardrailIds = await this.resolveTimeSeriesGuardrailIds(
      params.organizationId,
      params.selection,
    );
    const groupByGuardrail =
      guardrailIds !== undefined &&
      guardrailIds.length > 0 &&
      guardrailIds.length <= MAX_TIME_SERIES_BREAKDOWN_VALUES;

    const points = await getGatewayGuardrailFlaggedTimeSeriesFromEvents({
      projectId: recordingProjectId,
      fromTimestamp: params.fromTimestamp,
      toTimestamp: params.toTimestamp,
      granularity: params.granularity,
      guardrailIds,
      groupByGuardrail,
    });

    return { groupByGuardrail, points };
  }

  private async resolveTimeSeriesGuardrailIds(
    organizationId: string,
    selection: GatewayGuardrailTimeSeriesSelection | undefined,
  ): Promise<string[] | undefined> {
    if (!selection) return undefined;
    if (selection.type === "ids") return [...new Set(selection.ids)];
    const matching = await this.repository.listMatching({
      organizationId,
      searchQuery: selection.searchQuery,
    });
    return matching.map(({ id }) => id);
  }

  searchTargets(params: {
    organizationId: string;
    searchQuery?: string;
    limit: number;
  }) {
    return this.repository.searchTargets({
      organizationId: params.organizationId,
      memberRoles: GATEWAY_MEMBER_ROLES,
      searchQuery: params.searchQuery,
      limit: params.limit,
    });
  }

  async test(params: {
    organizationId: string;
    id?: string;
    type: GatewayExternalGuardrailType;
    config: unknown;
    apiKey?: string;
    bedrockExternalIdNonce?: string;
    sampleInput?: string;
  }) {
    if (params.type === "DECISION_MODEL") {
      const parsedConfig =
        EXTERNAL_GUARDRAIL_PROVIDERS.DECISION_MODEL.requireConfig(
          params.config,
        );
      const connection = await this.requireDecisionModelConnection(
        params.organizationId,
        parsedConfig.connectionId,
        parsedConfig.model,
      );
      const decisionModelResults = await validateDecisionModelGuardrail(
        parsedConfig,
        connection,
        { sampleInput: params.sampleInput },
      );
      return { success: true as const, decisionModelResults };
    }
    const provider = EXTERNAL_GUARDRAIL_PROVIDERS[params.type];
    const existing = params.id
      ? await this.findExternalCredential({
          organizationId: params.organizationId,
          id: params.id,
          type: params.type,
        })
      : null;
    const apiKey =
      params.apiKey ||
      (existing
        ? decryptStoredApiKey(params.type, existing.encryptedCredential)
        : (() => {
            throw new InvalidRequestError("Enter an API key");
          })());
    const externalId = provider.prepareExternalId({
      organizationId: params.organizationId,
      credential: apiKey,
      config: params.config,
      externalIdNonce: params.bedrockExternalIdNonce,
      storedExternalId: existing?.externalId,
    });
    await validateApiKeyGuardrail(params.type, params.config, apiKey, {
      organizationId: params.organizationId,
      externalId,
    });
    return { success: true as const };
  }

  previewRegex(params: { pattern: string; text: string }) {
    const parsed = GatewayGuardrailCustomRegexSchema.safeParse(params.pattern);
    if (!parsed.success) {
      return {
        valid: false,
        error:
          parsed.error.issues[0]?.message ?? "Enter a valid regular expression",
        errorCode: undefined,
        matches: [],
        truncated: false,
      };
    }
    return runRegexPreview(parsed.data, params.text);
  }

  previewContainsWords(params: { words: string[]; text: string }) {
    if (params.words.some(hasLoneSurrogate)) {
      return {
        valid: false,
        error: LONE_SURROGATE_ERROR_MESSAGE,
        errorCode: "invalid_character" as const,
        wordCount: 0,
        matches: [],
        truncated: false,
      };
    }
    const compiled = compileContainsWordsRule(
      params.words,
      GATEWAY_GUARDRAIL_MAX_CONTAINS_WORDS,
      GATEWAY_GUARDRAIL_MAX_CONTAINS_WORD_LENGTH,
    );
    if (!compiled.ok) {
      return {
        valid: false,
        error: compiled.error
          ? formatRegexValidationError(compiled.error)
          : "Enter valid words or phrases.",
        errorCode: compiled.error?.code,
        wordCount: compiled.words.length,
        matches: [],
        truncated: false,
      };
    }
    if (!compiled.pattern) {
      return {
        valid: true,
        errorCode: undefined,
        wordCount: 0,
        matches: [],
        truncated: false,
      };
    }
    return {
      ...runRegexPreview(compiled.pattern, params.text),
      wordCount: compiled.words.length,
    };
  }

  async create(
    params: {
      organizationId: string;
      name: string;
      scope?: GatewayGuardrailRecord["scope"];
      assignments: GatewayGuardrailAssignmentInput[];
      session: OrgAuthedContext["session"];
    } & (
      | {
          type: "REGEX";
          action: GatewayGuardrailActionForType<"REGEX">;
          redactionLabel?: string;
          presets: GatewayGuardrailPreset[];
          secretPrefixes?: string[];
          containsWords?: string[];
          customRegex?: string;
        }
      | {
          type: GatewayExternalGuardrailType;
          action: GatewayGuardrailActionForType<GatewayExternalGuardrailType>;
          config: unknown;
          apiKey?: string;
          bedrockExternalIdNonce?: string;
        }
    ),
  ) {
    const redactionLabel = normalizeRedactionLabel(
      params.type,
      params.action,
      params.type === "REGEX" ? params.redactionLabel : undefined,
    );
    let config: Prisma.InputJsonValue;
    let decisionModelConfig: GatewayDecisionModelGuardrailConfig | null = null;
    let encryptedCredential: string | null = null;
    let externalId: string | null = null;
    let compiledPatterns: string[] | null = null;
    if (params.type !== "REGEX") {
      if (params.type === "DECISION_MODEL") {
        const parsedConfig =
          EXTERNAL_GUARDRAIL_PROVIDERS.DECISION_MODEL.requireConfig(
            params.config,
          );
        const connection = await this.requireDecisionModelConnection(
          params.organizationId,
          parsedConfig.connectionId,
          parsedConfig.model,
        );
        await validateDecisionModelGuardrail(parsedConfig, connection);
        decisionModelConfig = parsedConfig;
        config = parsedConfig;
      } else {
        if (!params.apiKey) {
          throw new InvalidRequestError("Enter an API key");
        }
        const provider = EXTERNAL_GUARDRAIL_PROVIDERS[params.type];
        const parsedConfig = provider.requireConfig(
          params.config,
          params.apiKey,
        );
        externalId =
          provider.prepareExternalId({
            organizationId: params.organizationId,
            credential: params.apiKey,
            config: parsedConfig,
            externalIdNonce: params.bedrockExternalIdNonce,
          }) ?? null;
        await validateApiKeyGuardrail(
          params.type,
          parsedConfig,
          params.apiKey,
          {
            organizationId: params.organizationId,
            externalId,
          },
        );
        config = parsedConfig;
        encryptedCredential = encrypt(provider.encodeCredential(params.apiKey));
      }
    } else {
      const regexConfig = normalizeGuardrailConfig({
        presets: params.presets,
        secretPrefixes: params.secretPrefixes ?? [],
        containsWords: params.containsWords ?? [],
        customRegex: params.customRegex,
      });
      compiledPatterns = validateGuardrailPatterns(regexConfig);
      config = regexConfig;
    }

    const assignments = await this.normalizeAndValidateAssignments(
      params.organizationId,
      params.assignments,
    );

    const created = await this.writeGuardrail(async (tx) => {
      const repo = new GatewayGuardrailRepository(tx);
      const existingCount = await repo.countByOrganization(
        params.organizationId,
      );
      if (existingCount >= GATEWAY_GUARDRAIL_MAX_PER_ORGANIZATION) {
        throw new InvalidRequestError(GATEWAY_GUARDRAIL_LIMIT_ERROR_MESSAGE);
      }
      if (compiledPatterns !== null) {
        await assertOrgSizeLimit(repo, params.organizationId, compiledPatterns);
      }
      const resolvedScope = resolveSupportedGuardrailScope(
        params.action,
        params.scope ?? "LAST_TURN",
      );
      if (decisionModelConfig !== null) {
        await assertOrgDecisionModelSizeLimit(
          repo,
          params.organizationId,
          decisionModelConfig,
          resolvedScope,
        );
      }
      const record = await repo.create({
        organizationId: params.organizationId,
        name: params.name,
        type: params.type,
        action: params.action,
        scope: resolvedScope,
        redactionLabel,
        config,
        encryptedCredential,
        externalId,
        assignments,
        createdBy: params.session.user.id,
      });
      await audit(tx, {
        session: params.session,
        action: "create",
        after: record,
      });
      return record;
    });

    await invalidateGatewayResolveCacheForOrganization(params.organizationId);
    return toGuardrailDto(created, null, {
      canManageGateway: true,
      userId: params.session.user.id,
    });
  }

  async update(
    params: {
      organizationId: string;
      id: string;
      name: string;
      scope?: GatewayGuardrailRecord["scope"];
      assignments: GatewayGuardrailAssignmentInput[];
      session: OrgAuthedContext["session"];
    } & (
      | {
          type: "REGEX";
          action: GatewayGuardrailActionForType<"REGEX">;
          redactionLabel?: string;
          presets: GatewayGuardrailPreset[];
          secretPrefixes?: string[];
          containsWords?: string[];
          customRegex?: string;
        }
      | {
          type: GatewayExternalGuardrailType;
          action: GatewayGuardrailActionForType<GatewayExternalGuardrailType>;
          config: unknown;
          apiKey?: string;
          bedrockExternalIdNonce?: string;
        }
    ),
  ) {
    const redactionLabel = normalizeRedactionLabel(
      params.type,
      params.action,
      params.type === "REGEX" ? params.redactionLabel : undefined,
    );
    let nextExternalId: string | undefined;
    if (params.type !== "REGEX") {
      const existing = await this.findExternalCredential(params);
      if (params.type === "DECISION_MODEL") {
        const provider = EXTERNAL_GUARDRAIL_PROVIDERS.DECISION_MODEL;
        const parsedConfig = provider.requireConfig(params.config);
        if (!provider.isSameConfig(existing.config, parsedConfig)) {
          const connection = await this.requireDecisionModelConnection(
            params.organizationId,
            parsedConfig.connectionId,
            parsedConfig.model,
          );
          await validateDecisionModelGuardrail(parsedConfig, connection);
        }
      } else {
        const provider = EXTERNAL_GUARDRAIL_PROVIDERS[params.type];
        const normalizedConfig = provider.requireConfig(
          params.config,
          params.apiKey,
          existing.config,
        );
        const needsValidation =
          params.apiKey !== undefined ||
          !provider.isSameConfig(existing.config, normalizedConfig);
        if (needsValidation) {
          const effectiveCredential =
            params.apiKey ??
            decryptStoredApiKey(params.type, existing.encryptedCredential);
          nextExternalId = provider.prepareExternalId({
            organizationId: params.organizationId,
            credential: effectiveCredential,
            config: normalizedConfig,
            externalIdNonce: params.bedrockExternalIdNonce,
            storedExternalId: existing.externalId,
          });
          await validateApiKeyGuardrail(
            params.type,
            normalizedConfig,
            effectiveCredential,
            {
              organizationId: params.organizationId,
              externalId: nextExternalId,
            },
          );
        }
      }
    }

    const updated = await this.writeGuardrail(async (tx) => {
      const repo = new GatewayGuardrailRepository(tx);
      const existing = await repo.findById({
        organizationId: params.organizationId,
        id: params.id,
      });
      if (!existing) throw new LangfuseNotFoundError("Guardrail not found");
      if (existing.type !== params.type) {
        throw new InvalidRequestError("Guardrail type cannot be changed");
      }

      const existingApiKeyIds = new Set(
        existing.assignments.flatMap((assignment) =>
          assignment.apiKeyId ? [assignment.apiKeyId] : [],
        ),
      );
      const existingUserIds = new Set(
        existing.assignments.flatMap((assignment) =>
          assignment.userId ? [assignment.userId] : [],
        ),
      );
      const assignments = await this.normalizeAndValidateAssignments(
        params.organizationId,
        params.assignments,
        { existingApiKeyIds, existingUserIds, repository: repo },
      );

      const resolvedScope = resolveSupportedGuardrailScope(
        params.action,
        params.scope ?? existing.scope,
      );
      let config: Prisma.InputJsonValue;
      let encryptedCredential: string | undefined;
      if (params.type !== "REGEX") {
        if (params.type === "DECISION_MODEL") {
          const parsedConfig =
            EXTERNAL_GUARDRAIL_PROVIDERS.DECISION_MODEL.requireConfig(
              params.config,
            );
          await assertOrgDecisionModelSizeLimit(
            repo,
            params.organizationId,
            parsedConfig,
            resolvedScope,
            existing.id,
          );
          config = parsedConfig;
        } else {
          const provider = EXTERNAL_GUARDRAIL_PROVIDERS[params.type];
          config = provider.requireConfig(
            params.config,
            params.apiKey,
            existing.config,
          );
          if (params.apiKey !== undefined) {
            encryptedCredential = encrypt(
              provider.encodeCredential(params.apiKey),
            );
          }
        }
      } else {
        // Preserve stored preset IDs unknown to this build (e.g. from a newer pod during rollout).
        const existingConfig = GatewayRegexGuardrailConfigSchema.safeParse(
          existing.config,
        );
        const preservedUnknownPresets = existingConfig.success
          ? existingConfig.data.presets.filter(
              (preset) => !isKnownGuardrailPreset(preset),
            )
          : [];
        const regexConfig = normalizeGuardrailConfig({
          presets: [...params.presets, ...preservedUnknownPresets],
          secretPrefixes: params.secretPrefixes ?? [],
          containsWords: params.containsWords ?? [],
          customRegex: params.customRegex,
        });
        const ruleConfigChanged =
          !existingConfig.success ||
          !isSameRegexRuleConfig(existingConfig.data, regexConfig);
        if (ruleConfigChanged) {
          const compiledPatterns = validateGuardrailPatterns(regexConfig);
          await assertOrgSizeLimit(
            repo,
            params.organizationId,
            compiledPatterns,
            existing.id,
          );
        }
        config = regexConfig;
      }

      const record = await repo.update({
        organizationId: params.organizationId,
        id: existing.id,
        name: params.name,
        action: params.action,
        scope: resolvedScope,
        redactionLabel,
        config,
        encryptedCredential,
        ...(nextExternalId !== undefined ? { externalId: nextExternalId } : {}),
        assignments,
      });
      await audit(tx, {
        session: params.session,
        action: "update",
        before: existing,
        after: record,
      });
      return record;
    });

    await invalidateGatewayResolveCacheForOrganization(params.organizationId);
    return toGuardrailDto(updated, null, {
      canManageGateway: true,
      userId: params.session.user.id,
    });
  }

  async deleteMany(params: {
    organizationId: string;
    target: GatewayGuardrailDeleteTarget;
    session: OrgAuthedContext["session"];
  }) {
    const ids = await this.resolveBulkTargetIds(
      params.organizationId,
      params.target,
      "deleted",
    );
    if (ids.length === 0) return { deletedCount: 0 };

    const existing = await this.repository.findByIds({
      organizationId: params.organizationId,
      ids,
    });
    if (existing.length === 0) return { deletedCount: 0 };

    await this.prisma.$transaction(async (tx) => {
      await new GatewayGuardrailRepository(tx).deleteMany({
        organizationId: params.organizationId,
        ids: existing.map(({ id }) => id),
      });
      for (const record of existing) {
        await audit(tx, {
          session: params.session,
          action: "delete",
          before: record,
        });
      }
    });

    await invalidateGatewayResolveCacheForOrganization(params.organizationId);
    return { deletedCount: existing.length };
  }

  async setAssignmentsForMany(params: {
    organizationId: string;
    target: GatewayGuardrailDeleteTarget;
    assignments: GatewayGuardrailAssignmentInput[];
    session: OrgAuthedContext["session"];
  }) {
    const ids = await this.resolveBulkTargetIds(
      params.organizationId,
      params.target,
      "updated",
    );
    if (ids.length === 0) return { updatedCount: 0 };

    const assignments = await this.normalizeAndValidateAssignments(
      params.organizationId,
      params.assignments,
    );

    const updatedCount = await this.prisma.$transaction(async (tx) => {
      const repo = new GatewayGuardrailRepository(tx);
      const beforeRows = await repo.findByIds({
        organizationId: params.organizationId,
        ids,
      });
      if (beforeRows.length === 0) return 0;

      const existingIds = beforeRows.map(({ id }) => id);
      const beforeById = new Map(beforeRows.map((row) => [row.id, row]));
      const afterRows = await repo.replaceAssignmentsForIds({
        organizationId: params.organizationId,
        ids: existingIds,
        assignments,
      });

      for (const after of afterRows) {
        await audit(tx, {
          session: params.session,
          action: "update",
          before: beforeById.get(after.id),
          after,
        });
      }
      return afterRows.length;
    });

    if (updatedCount > 0) {
      await invalidateGatewayResolveCacheForOrganization(params.organizationId);
    }
    return { updatedCount };
  }

  private async requireDecisionModelConnection(
    organizationId: string,
    connectionId: string | null,
    model: string,
  ): Promise<ResolvedGuardrailConnection> {
    if (!connectionId) {
      throw new InvalidRequestError("Select a gateway connection");
    }
    const connection =
      await this.providerRepository.getConnectionWithCredential({
        organizationId,
        id: connectionId,
      });
    if (!connection) {
      throw new LangfuseNotFoundError("Selected gateway connection not found");
    }
    if (connection.status !== "ENABLED") {
      throw new InvalidRequestError(
        "Selected gateway connection is not enabled",
      );
    }
    const provider = connection.provider as GatewayProviderName;
    if (!providerSupportsApiFormat(provider, "openai.decisions")) {
      throw new InvalidRequestError(
        "Selected gateway connection does not support decision models",
      );
    }
    if (
      !isGatewayModelAllowed(
        toGatewayAllowedModelsSet(connection.allowedModels),
        model,
      )
    ) {
      throw new InvalidRequestError(
        "Selected model is not enabled on this gateway connection",
      );
    }
    return {
      id: connection.id,
      provider,
      baseURL: connection.baseURL,
      config: connection.config,
      allowedModels: connection.allowedModels,
      encryptedCredential: connection.encryptedCredential,
      extraHeaders: connection.extraHeaders,
    };
  }

  private async findExternalCredential(params: {
    organizationId: string;
    id: string;
    type: GatewayExternalGuardrailType;
  }) {
    const existing = await this.repository.findCredentialById({
      organizationId: params.organizationId,
      id: params.id,
    });
    if (!existing) throw new LangfuseNotFoundError("Guardrail not found");
    if (existing.type !== params.type) {
      throw new InvalidRequestError("Guardrail type cannot be changed");
    }
    return existing;
  }

  private async resolveBulkTargetIds(
    organizationId: string,
    target: GatewayGuardrailDeleteTarget,
    actionVerb: "deleted" | "updated",
  ) {
    const ids =
      target.type === "ids"
        ? [...new Set(target.ids)]
        : (
            await this.repository.listMatching({
              organizationId,
              searchQuery: target.searchQuery,
            })
          ).map(({ id }) => id);

    if (ids.length > GATEWAY_GUARDRAIL_MAX_BULK_DELETE) {
      throw new InvalidRequestError(
        `At most ${GATEWAY_GUARDRAIL_MAX_BULK_DELETE} guardrails can be ${actionVerb} at once. Narrow the search filter.`,
      );
    }
    return ids;
  }

  private async normalizeAndValidateAssignments(
    organizationId: string,
    assignments: GatewayGuardrailAssignmentInput[],
    existing?: {
      existingApiKeyIds: ReadonlySet<string>;
      existingUserIds: ReadonlySet<string>;
      repository?: GatewayGuardrailRepository;
    },
  ): Promise<GatewayGuardrailAssignmentInput[]> {
    const deduped = deduplicateAssignments(assignments);
    if (deduped.length === 0) {
      throw new InvalidRequestError("Select who this guardrail applies to");
    }
    const hasOrgScope = deduped.some(
      (assignment) => assignment.scope === "ORGANIZATION",
    );
    if (hasOrgScope && deduped.length > 1) {
      throw new InvalidRequestError(
        "Everyone cannot be combined with specific users or API keys",
      );
    }
    if (hasOrgScope) return [{ scope: "ORGANIZATION" }];

    // Only validate targets being newly added; existing assignments stay editable even if a member was removed.
    const apiKeyIds = deduped.flatMap((assignment) =>
      assignment.scope === "API_KEY" &&
      !existing?.existingApiKeyIds.has(assignment.apiKeyId)
        ? [assignment.apiKeyId]
        : [],
    );
    const userIds = deduped.flatMap((assignment) =>
      assignment.scope === "USER" &&
      !existing?.existingUserIds.has(assignment.userId)
        ? [assignment.userId]
        : [],
    );
    if (apiKeyIds.length === 0 && userIds.length === 0) {
      return deduped;
    }
    const repo = existing?.repository ?? this.repository;
    const valid = await repo.findValidTargetIds({
      organizationId,
      apiKeyIds,
      userIds,
    });
    if (apiKeyIds.some((id) => !valid.apiKeyIds.has(id))) {
      throw new LangfuseNotFoundError("Selected gateway key not found");
    }
    if (userIds.some((id) => !valid.userIds.has(id))) {
      throw new LangfuseNotFoundError("Selected organization member not found");
    }
    return deduped;
  }

  private async writeGuardrail<T>(
    run: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    try {
      return await this.prisma.$transaction(run);
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        throw new LangfuseConflictError(DUPLICATE_NAME_MESSAGE);
      }
      throw error;
    }
  }

  private async readFlaggedCounts7d(
    projectId: string,
    organizationId: string,
    guardrailIds: string[],
  ): Promise<Map<string, number> | null> {
    const since = new Date(
      Date.now() - GATEWAY_GUARDRAIL_FLAGGED_WINDOW_DAYS * DAY_MS,
    );
    try {
      const counts = await getGatewayGuardrailFlaggedCountsFromEvents({
        projectId,
        guardrailIds,
        since,
      });
      return new Map(
        counts.map(({ guardrailId, count }) => [guardrailId, count]),
      );
    } catch (error) {
      logger.warn("Failed to read 7-day gateway guardrail flagged counts", {
        organizationId,
        error,
      });
      return null;
    }
  }
}

function decryptStoredApiKey(
  type: GatewayExternalGuardrailType,
  encryptedCredential: string | null,
): string {
  if (!encryptedCredential) {
    throw new InvalidRequestError("Enter an API key");
  }
  return EXTERNAL_GUARDRAIL_PROVIDERS[type].decodeCredential(
    decrypt(encryptedCredential),
  );
}

function deduplicateAssignments(
  assignments: GatewayGuardrailAssignmentInput[],
): GatewayGuardrailAssignmentInput[] {
  const seen = new Set<string>();
  const result: GatewayGuardrailAssignmentInput[] = [];
  for (const assignment of assignments) {
    const key = assignmentKey(assignment);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(assignment);
  }
  return result;
}

function assignmentKey(assignment: GatewayGuardrailAssignmentInput): string {
  switch (assignment.scope) {
    case "ORGANIZATION":
      return "ORGANIZATION";
    case "API_KEY":
      return `API_KEY:${assignment.apiKeyId}`;
    case "USER":
      return `USER:${assignment.userId}`;
  }
}

const REGEX_META_CHARS = /[.*+?^${}()|[\]\\]/g;

function runRegexPreview(pattern: string, text: string) {
  const result = previewRegexRule(
    pattern,
    text.slice(0, GATEWAY_GUARDRAIL_PREVIEW_TEXT_MAX_LENGTH),
    GATEWAY_GUARDRAIL_MAX_RULE_BYTES,
  );
  if (!result.valid) {
    return {
      valid: false,
      error: result.error
        ? formatRegexValidationError(result.error)
        : "Enter a valid regular expression.",
      errorCode: result.error?.code,
      matches: [],
      truncated: false,
    };
  }
  return {
    valid: true,
    errorCode: undefined,
    matches: result.matches,
    truncated: result.truncated,
  };
}

function hasLoneSurrogate(value: string) {
  return LONE_SURROGATE_REGEX.test(value);
}

/** Expands a stored guardrail config into the regex patterns sent to `ai-gateway`. */
function compileGuardrailConfigPatterns(config: {
  presets?: readonly string[];
  secretPrefixes?: readonly string[];
  containsWords?: readonly string[];
  customRegex?: string | null;
}): string[] {
  const patterns: string[] = [];
  for (const preset of config.presets ?? []) {
    if (isKnownGuardrailPreset(preset)) {
      patterns.push(...GATEWAY_GUARDRAIL_PRESETS[preset].patterns);
    }
  }
  for (const prefix of config.secretPrefixes ?? []) {
    if (
      prefix.length >= GATEWAY_GUARDRAIL_SECRET_PREFIX_MIN_LENGTH &&
      prefix.length <= GATEWAY_GUARDRAIL_SECRET_PREFIX_MAX_LENGTH &&
      PRINTABLE_ASCII_NO_WHITESPACE_REGEX.test(prefix)
    ) {
      const escaped = prefix.replace(REGEX_META_CHARS, "\\$&");
      patterns.push(
        `(?:^|[^A-Za-z0-9_-])(?<__lf_match>${escaped}[A-Za-z0-9_-]{${GATEWAY_GUARDRAIL_SECRET_BODY_MIN_LENGTH},})(?:$|[^A-Za-z0-9_-])`,
      );
    }
  }
  if (
    config.containsWords &&
    config.containsWords.length > 0 &&
    !config.containsWords.some(hasLoneSurrogate)
  ) {
    const compiled = compileContainsWordsRule([...config.containsWords]);
    if (compiled.ok && compiled.pattern) {
      patterns.push(compiled.pattern);
    }
  }
  if (config.customRegex && config.customRegex.length > 0) {
    patterns.push(config.customRegex);
  }
  return patterns;
}

function normalizeGuardrailConfig(input: {
  presets: string[];
  secretPrefixes: string[];
  containsWords: string[];
  customRegex?: string;
}) {
  const presets = [...new Set(input.presets)];
  const secretPrefixes = [...new Set(input.secretPrefixes)];
  let containsWords: string[] = [];
  if (input.containsWords.length > 0) {
    if (input.containsWords.some(hasLoneSurrogate)) {
      throw new InvalidRequestError(LONE_SURROGATE_ERROR_MESSAGE);
    }
    const compiled = compileContainsWordsRule(
      input.containsWords,
      GATEWAY_GUARDRAIL_MAX_CONTAINS_WORDS,
      GATEWAY_GUARDRAIL_MAX_CONTAINS_WORD_LENGTH,
    );
    if (!compiled.ok) {
      throw new InvalidRequestError(
        compiled.error
          ? formatRegexValidationError(compiled.error)
          : GATEWAY_GUARDRAIL_RULE_SIZE_LIMIT_ERROR_MESSAGE,
      );
    }
    containsWords = compiled.words;
  }
  let customRegex: string | undefined;
  if (input.customRegex !== undefined && input.customRegex.length > 0) {
    const parsed = GatewayGuardrailCustomRegexSchema.safeParse(
      input.customRegex,
    );
    if (!parsed.success) {
      throw new InvalidRequestError(
        parsed.error.issues[0]?.message ?? "Enter a valid regular expression",
      );
    }
    customRegex = parsed.data;
  }
  if (
    presets.length === 0 &&
    secretPrefixes.length === 0 &&
    containsWords.length === 0 &&
    customRegex === undefined
  ) {
    throw new InvalidRequestError(
      "Configure at least one pattern, prefix, keyword, or custom regex to detect",
    );
  }
  return {
    presets,
    ...(secretPrefixes.length > 0 ? { secretPrefixes } : {}),
    ...(containsWords.length > 0 ? { containsWords } : {}),
    ...(customRegex !== undefined ? { customRegex } : {}),
  };
}

function isSameStringSet(a: readonly string[], b: readonly string[]): boolean {
  const setA = new Set(a);
  const setB = new Set(b);
  if (setA.size !== setB.size) return false;
  for (const value of setA) {
    if (!setB.has(value)) return false;
  }
  return true;
}

function isSameRegexRuleConfig(
  existing: {
    presets: readonly string[];
    secretPrefixes: readonly string[];
    containsWords: readonly string[];
    customRegex?: string;
  },
  next: {
    presets: readonly string[];
    secretPrefixes?: readonly string[];
    containsWords?: readonly string[];
    customRegex?: string;
  },
): boolean {
  const nextWords = next.containsWords ?? [];
  const sameContains =
    !existing.containsWords.some(hasLoneSurrogate) &&
    !nextWords.some(hasLoneSurrogate) &&
    compileContainsWordsRule([...existing.containsWords]).pattern ===
      compileContainsWordsRule([...nextWords]).pattern;
  return (
    isSameStringSet(existing.presets, next.presets) &&
    isSameStringSet(existing.secretPrefixes, next.secretPrefixes ?? []) &&
    sameContains &&
    (existing.customRegex ?? undefined) === (next.customRegex ?? undefined)
  );
}

function formatRegexValidationError(error: ValidationError): string {
  switch (error.code) {
    case "empty_pattern":
      return "Enter a regular expression.";
    case "matches_empty_string":
      return "Pattern cannot match empty text (for example `x?` or `\\d*`). Require at least one character.";
    case "unicode_not_allowed":
      return GATEWAY_GUARDRAIL_UNICODE_NOT_ALLOWED_ERROR_MESSAGE;
    case "unsupported_lookaround":
      return GATEWAY_GUARDRAIL_UNSUPPORTED_LOOKAROUND_ERROR_MESSAGE;
    case "unsupported_backreference":
      return GATEWAY_GUARDRAIL_UNSUPPORTED_BACKREFERENCE_ERROR_MESSAGE;
    case "size_limit_exceeded":
      return GATEWAY_GUARDRAIL_RULE_SIZE_LIMIT_ERROR_MESSAGE;
    case "syntax_error":
      return `Invalid regular expression: ${error.message}`;
    case "invalid_character":
    case "word_too_long":
    case "too_many_words":
      return error.message;
    default:
      return assertUnreachable(error.code);
  }
}

function validateGuardrailPatterns(config: {
  presets: string[];
  secretPrefixes?: string[];
  containsWords?: string[];
  customRegex?: string;
}): string[] {
  const patterns = compileGuardrailConfigPatterns(config);
  const report = validateRegexRules(patterns, GATEWAY_GUARDRAIL_MAX_RULE_BYTES);
  if (!report.ok) {
    const error =
      report.rules.find((rule) => rule.error)?.error ?? report.set_error;
    throw new InvalidRequestError(
      error
        ? formatRegexValidationError(error)
        : GATEWAY_GUARDRAIL_RULE_SIZE_LIMIT_ERROR_MESSAGE,
    );
  }
  return patterns;
}

async function assertOrgSizeLimit(
  repo: GatewayGuardrailRepository,
  organizationId: string,
  newPatterns: string[],
  excludeId?: string,
) {
  const existing = await repo.listConfigsByOrganization({
    organizationId,
    excludeId,
  });
  const existingPatterns: string[] = [];
  for (const row of existing) {
    const parsed = GatewayRegexGuardrailConfigSchema.safeParse(row.config);
    if (!parsed.success) continue;
    existingPatterns.push(...compileGuardrailConfigPatterns(parsed.data));
  }

  // Drop uncompilable legacy stored patterns (which the gateway also skips) so
  // a stale row cannot block unrelated saves.
  let report = validateRegexRules(
    [...existingPatterns, ...newPatterns],
    GATEWAY_GUARDRAIL_MAX_ORG_BYTES,
  );
  if (!report.ok && !report.set_error && existingPatterns.length > 0) {
    const validExisting = existingPatterns.filter(
      (_, index) => !report.rules[index]?.error,
    );
    report = validateRegexRules(
      [...validExisting, ...newPatterns],
      GATEWAY_GUARDRAIL_MAX_ORG_BYTES,
    );
  }
  if (!report.ok) {
    throw new InvalidRequestError(
      GATEWAY_GUARDRAIL_ORG_SIZE_LIMIT_ERROR_MESSAGE,
    );
  }
}

function decisionModelResolveBytes(
  config: GatewayDecisionModelGuardrailConfig,
  scope: GatewayGuardrailRecord["scope"],
): number {
  const singleCopyBytes = measureDecisionModelQuestionsBytes(config.questions);
  // Input-and-output scopes emit the guardrail into both `guardrails` and `response_guardrails`.
  const copies =
    scope === "LAST_TURN_AND_OUTPUT" || scope === "ENTIRE_INPUT_AND_OUTPUT"
      ? 2
      : 1;
  return singleCopyBytes * copies;
}

async function assertOrgDecisionModelSizeLimit(
  repo: GatewayGuardrailRepository,
  organizationId: string,
  nextConfig: GatewayDecisionModelGuardrailConfig,
  nextScope: GatewayGuardrailRecord["scope"],
  excludeId?: string,
) {
  const existing = await repo.listDecisionModelConfigsByOrganization({
    organizationId,
    excludeId,
  });
  let totalBytes = decisionModelResolveBytes(nextConfig, nextScope);
  for (const row of existing) {
    const parsed = EXTERNAL_GUARDRAIL_PROVIDERS.DECISION_MODEL.parseConfig(
      row.config,
    );
    if (!parsed) continue;
    totalBytes += decisionModelResolveBytes(parsed, row.scope);
  }
  if (totalBytes > GATEWAY_DECISION_MODEL_MAX_ORG_BYTES) {
    throw new InvalidRequestError(
      GATEWAY_DECISION_MODEL_ORG_SIZE_LIMIT_ERROR_MESSAGE,
    );
  }
}

function normalizeRedactionLabel(
  type: GatewayGuardrailRecord["type"],
  action: GatewayGuardrailRecord["action"],
  rawLabel: string | undefined,
): string | null {
  if (
    !GATEWAY_GUARDRAIL_TYPE_CAPABILITIES[type].supportsRedactionLabel ||
    action !== "REDACT"
  ) {
    return null;
  }
  if (rawLabel === undefined) return GATEWAY_GUARDRAIL_DEFAULT_REDACTION_LABEL;
  const parsed = GatewayGuardrailRedactionLabelSchema.safeParse(rawLabel);
  if (!parsed.success) {
    throw new InvalidRequestError(
      parsed.error.issues[0]?.message ?? "Enter a valid replacement label",
    );
  }
  return parsed.data;
}

function toGuardrailDto(
  record: GatewayGuardrailRecord,
  flaggedCounts: Map<string, number> | null,
  viewer: { canManageGateway: boolean; userId: string },
) {
  const parsedRegex =
    record.type !== "REGEX"
      ? null
      : GatewayRegexGuardrailConfigSchema.safeParse(record.config);
  const presets = parsedRegex?.success
    ? parsedRegex.data.presets.filter(isKnownGuardrailPreset)
    : [];
  const secretPrefixes = parsedRegex?.success
    ? parsedRegex.data.secretPrefixes
    : [];
  const containsWords = parsedRegex?.success
    ? parsedRegex.data.containsWords
    : [];
  const customRegex = parsedRegex?.success
    ? (parsedRegex.data.customRegex ?? null)
    : null;
  const externalConfig = isExternalGuardrailType(record.type)
    ? EXTERNAL_GUARDRAIL_PROVIDERS[record.type].parseConfig(record.config)
    : null;

  const action = resolveSupportedGuardrailAction(record.type, record.action);

  return {
    id: record.id,
    name: record.name,
    type: record.type,
    action,
    scope: resolveSupportedGuardrailScope(action, record.scope),
    redactionLabel: record.redactionLabel,
    presets,
    secretPrefixes,
    containsWords,
    customRegex,
    externalConfig,
    assignments: record.assignments.map((assignment) => {
      switch (assignment.scope) {
        case "ORGANIZATION":
          return {
            id: assignment.id,
            scope: "ORGANIZATION" as const,
            label: "Everyone",
          };
        case "API_KEY": {
          const canSeeKey =
            viewer.canManageGateway ||
            assignment.apiKey?.userId === viewer.userId;
          if (!canSeeKey) {
            return {
              id: assignment.id,
              scope: "API_KEY" as const,
              apiKeyId: null,
              label: null,
            };
          }
          return {
            id: assignment.id,
            scope: "API_KEY" as const,
            apiKeyId: assignment.apiKeyId!,
            label:
              assignment.apiKey?.note ??
              assignment.apiKey?.displaySecretKey ??
              assignment.apiKeyId!,
          };
        }
        case "USER": {
          const canSeeUser =
            viewer.canManageGateway || assignment.userId === viewer.userId;
          if (!canSeeUser) {
            return {
              id: assignment.id,
              scope: "USER" as const,
              userId: null,
              label: null,
              secondaryLabel: undefined,
            };
          }
          return {
            id: assignment.id,
            scope: "USER" as const,
            userId: assignment.userId!,
            label:
              assignment.user?.name ||
              assignment.user?.email ||
              assignment.userId!,
            secondaryLabel:
              assignment.user?.name && assignment.user.email
                ? assignment.user.email
                : undefined,
          };
        }
        default:
          return assertUnreachable(assignment.scope);
      }
    }),
    flaggedCount7d: flaggedCounts ? (flaggedCounts.get(record.id) ?? 0) : null,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

const EXTERNAL_GUARDRAIL_TEST_TIMEOUT_MS = 10_000;
const EXTERNAL_GUARDRAIL_TEST_FAILED_MESSAGE = "Guardrail test failed";

// Mirrors the gateway's `moderation_origin` region-to-host mapping.
const OPENAI_MODERATION_ORIGINS = {
  us: "https://api.openai.com",
  eu: "https://eu.api.openai.com",
} as const satisfies Record<
  GatewayOpenAiModerationGuardrailConfig["region"],
  string
>;

// Mirrors the gateway's `lakera::origin` region-to-host mapping.
const LAKERA_GUARD_ORIGINS = {
  eu: "https://eu.api.lakera.ai",
  us: "https://us.api.lakera.ai",
  "ap-southeast-1": "https://ap-southeast-1.api.lakera.ai",
} as const satisfies Record<GatewayLakeraGuardrailConfig["region"], string>;

async function validateApiKeyGuardrail(
  type: Exclude<GatewayExternalGuardrailType, "DECISION_MODEL">,
  rawConfig: unknown,
  apiKey: string,
  context?: { organizationId?: string; externalId?: string | null },
): Promise<void> {
  switch (type) {
    case "BEDROCK": {
      const config =
        EXTERNAL_GUARDRAIL_PROVIDERS.BEDROCK.requireConfig(rawConfig);
      const origin = bedrockRuntimeOrigin({ region: config.region });
      const url = `${origin}/guardrail/${encodeURIComponent(config.guardrailId)}/version/${encodeURIComponent(config.guardrailVersion)}/apply`;
      const body = { source: "INPUT", content: [{ text: { text: "Hello" } }] };
      const isExpectedResponse = (json: unknown) => {
        const action = (json as { action?: unknown } | null)?.action;
        return action === "NONE" || action === "GUARDRAIL_INTERVENED";
      };
      const iamRole = parseBedrockIamRole(apiKey);
      if (!iamRole) {
        await postExternalGuardrailTest({
          url,
          apiKey,
          body,
          providerName: "Amazon Bedrock",
          unreachableMessage:
            "Could not reach Amazon Bedrock in the selected region.",
          isExpectedResponse,
        });
        return;
      }
      if (!context?.organizationId || !context?.externalId) {
        throw new InvalidRequestError(
          "The external ID for IAM role auth is missing. Reopen the form and try again.",
        );
      }
      const serializedBody = JSON.stringify(body);
      let signedHeaders: Record<string, string>;
      try {
        signedHeaders = await signGatewayBedrockRoleRequest({
          method: "POST",
          url: new URL(url),
          region: config.region,
          headers: {
            "content-type": "application/json",
            accept: "application/json",
          },
          body: serializedBody,
          organizationId: context.organizationId,
          roleArn: iamRole.roleArn,
          externalId: context.externalId,
          scope: "guardrail",
        });
      } catch (error) {
        rethrowBedrockRoleValidationError(error);
      }
      await postExternalGuardrailTest({
        url,
        headers: signedHeaders,
        body,
        serializedBody,
        providerName: "Amazon Bedrock",
        unreachableMessage:
          "Could not reach Amazon Bedrock in the selected region.",
        isExpectedResponse,
      });
      return;
    }
    case "OPENAI_MODERATION": {
      const config =
        EXTERNAL_GUARDRAIL_PROVIDERS.OPENAI_MODERATION.requireConfig(rawConfig);
      await postExternalGuardrailTest({
        url: `${OPENAI_MODERATION_ORIGINS[config.region]}/v1/moderations`,
        apiKey,
        body: { model: "omni-moderation-latest", input: ["Hello"] },
        providerName: "OpenAI",
        unreachableMessage: "Could not reach the OpenAI Moderation API.",
        isExpectedResponse: (json) => {
          const results = (json as { results?: unknown } | null)?.results;
          return Array.isArray(results) && results.length === 1;
        },
      });
      return;
    }
    case "LAKERA": {
      const config =
        EXTERNAL_GUARDRAIL_PROVIDERS.LAKERA.requireConfig(rawConfig);
      await postExternalGuardrailTest({
        url: `${LAKERA_GUARD_ORIGINS[config.region]}/v2/guard`,
        apiKey,
        body: {
          messages: [{ role: "user", content: "Hello" }],
          ...(config.projectId ? { project_id: config.projectId } : {}),
        },
        providerName: "Lakera Guard",
        unreachableMessage:
          "Could not reach Lakera Guard in the selected region.",
        isExpectedResponse: (json) =>
          typeof (json as { flagged?: unknown } | null)?.flagged === "boolean",
      });
      return;
    }
    default:
      assertUnreachable(type);
  }
}

async function validateDecisionModelGuardrail(
  config: GatewayDecisionModelGuardrailConfig,
  connection: ResolvedGuardrailConnection,
  options?: { sampleInput?: string },
): Promise<DecisionModelGuardrailTestQuestionResult[]> {
  let apiKey: string;
  let extraHeaders: Record<string, string>;
  try {
    apiKey = decrypt(connection.encryptedCredential);
    extraHeaders = decryptAndParseExtraHeaders(connection.extraHeaders) ?? {};
  } catch {
    throw new InvalidRequestError(
      "Selected gateway connection credentials could not be read. Re-save the connection and try again.",
    );
  }
  const upstream = getGatewayUpstream({
    provider: connection.provider,
    apiFormat: "openai.decisions",
    config: connection.config,
    baseURL: connection.baseURL,
    credential: apiKey,
  });

  const expectedNames = config.questions.map((question) => question.id);
  const json = await postExternalGuardrailTest({
    url: `${upstream.baseUrl.replace(/\/+$/, "")}/decisions`,
    apiKey,
    baseURL: connection.baseURL,
    extraHeaders,
    body: {
      model: config.model,
      input: options?.sampleInput ?? "Hello",
      questions: config.questions.map((question) => ({
        type: "predicate",
        name: question.id,
        instructions: formatDecisionModelPredicateInstructions(
          question.question,
          question.criteria,
        ),
      })),
    },
    providerName: "Decision model",
    unreachableMessage:
      "Could not reach the decision model endpoint on the selected connection.",
    isExpectedResponse: (response) =>
      extractPredicateProbabilities(response, expectedNames) !== null,
  });

  const probabilities = extractPredicateProbabilities(json, expectedNames)!;
  return config.questions.map((question) => {
    const probability = probabilities.get(question.id)!;
    return {
      id: question.id,
      question: question.question,
      probability,
      threshold: question.threshold,
      matched: probability >= question.threshold,
    };
  });
}

async function postExternalGuardrailTest(
  params: {
    url: string;
    body: unknown;
    serializedBody?: string;
    providerName: string;
    unreachableMessage: string;
    isExpectedResponse: (json: unknown) => boolean;
    baseURL?: string | null;
    extraHeaders?: Record<string, string>;
  } & (
    | { apiKey: string; headers?: undefined }
    | { apiKey?: undefined; headers: Record<string, string> }
  ),
) {
  const extraHeaders = params.extraHeaders ?? {};
  const fetcher = getGatewayFetch({
    baseURL: params.baseURL ?? null,
    extraHeaders,
    logContext: `AI Gateway ${params.providerName} guardrail validation`,
  });

  const headers = params.headers ?? {
    ...extraHeaders,
    authorization: `Bearer ${params.apiKey}`,
    "content-type": "application/json",
    accept: "application/json",
  };
  const bodyString = params.serializedBody ?? JSON.stringify(params.body);

  let response: Response;
  try {
    response = await fetcher(params.url, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(EXTERNAL_GUARDRAIL_TEST_TIMEOUT_MS),
      headers,
      body: bodyString,
    });
  } catch (error) {
    if (error instanceof InvalidRequestError) throw error;
    throw new ProviderCredentialRejectedError(
      { status: null, body: params.unreachableMessage },
      EXTERNAL_GUARDRAIL_TEST_FAILED_MESSAGE,
    );
  }

  const body = await response.text().catch(() => "");
  if (!response.ok) {
    throw new ProviderCredentialRejectedError(
      {
        status: response.status,
        body:
          body ||
          response.statusText ||
          `${params.providerName} rejected the request.`,
      },
      EXTERNAL_GUARDRAIL_TEST_FAILED_MESSAGE,
    );
  }

  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    json = null;
  }
  if (!params.isExpectedResponse(json)) {
    throw new ProviderCredentialRejectedError(
      {
        status: response.status,
        body: `Unexpected response from ${params.providerName}.`,
      },
      EXTERNAL_GUARDRAIL_TEST_FAILED_MESSAGE,
    );
  }
  return json;
}

function extractPredicateProbabilities(
  json: unknown,
  expectedNames: readonly string[],
): Map<string, number> | null {
  if (!json || typeof json !== "object" || !("answers" in json)) return null;
  const answers = (json as { answers?: unknown }).answers;
  if (!Array.isArray(answers)) return null;

  const probabilities = new Map<string, number>();
  for (const name of expectedNames) {
    const matching = answers.filter(
      (entry): entry is Record<string, unknown> =>
        Boolean(entry) &&
        typeof entry === "object" &&
        (entry as { name?: unknown }).name === name,
    );
    if (matching.length !== 1) return null;
    const answer = matching[0];
    if (
      answer.type !== "predicate" ||
      typeof answer.probability !== "number" ||
      !Number.isFinite(answer.probability) ||
      answer.probability < 0 ||
      answer.probability > 1
    ) {
      return null;
    }
    probabilities.set(name, answer.probability);
  }
  return probabilities;
}

function audit(
  tx: Prisma.TransactionClient,
  params: {
    session: OrgAuthedContext["session"];
    action: "create" | "update" | "delete";
    before?: GatewayGuardrailRecord;
    after?: GatewayGuardrailRecord;
  },
) {
  const guardrail = params.after ?? params.before!;
  return auditLog(
    {
      session: params.session,
      resourceType: "gatewayGuardrail",
      resourceId: guardrail.id,
      action: params.action,
      before: params.before,
      after: params.after,
    },
    tx,
  );
}
