import { randomUUID } from "crypto";
import {
  InvalidRequestError,
  LangfuseConflictError,
  LangfuseNotFoundError,
} from "@langfuse/shared";
import { Prisma, type PrismaClient } from "@langfuse/shared/src/db";
import { encryptSecretHeaders } from "@langfuse/shared/src/server";

import {
  GATEWAY_VIRTUAL_MODEL_MAX_PER_ORGANIZATION,
  GATEWAY_VIRTUAL_MODEL_MAX_TOTAL_CONFIG_JSON_BYTES,
  GATEWAY_VIRTUAL_MODEL_NAMESPACE,
} from "@/src/features/ai-gateway/constants/gatewayVirtualModels";
import { formatGatewayModelSlug } from "@/src/features/ai-gateway/fns/formatGatewayModelSlug";
import { formatVirtualModelTargetValue } from "@/src/features/ai-gateway/fns/virtualModels/formatVirtualModelTargetValue";
import { intersectGatewayApiFormats } from "@/src/features/ai-gateway/fns/virtualModels/intersectGatewayApiFormats";
import { GatewayModelCatalogService } from "@/src/features/ai-gateway/server/provider/models/gatewayModelCatalogService";
import type { GatewayApiFormat } from "@/src/features/ai-gateway/server/provider/registry";
import { invalidateGatewayResolveCacheForOrganization } from "@/src/features/ai-gateway/server/resolve/gatewayResolveCache";
import {
  getServerVirtualModelTargetApiFormats,
  providerReportsModelApiFormatsInCatalog,
} from "./getServerVirtualModelTargetApiFormats";
import {
  type GatewayVirtualModelConfig,
  type GatewayVirtualModelHeaderConfig,
  type GatewayVirtualModelHeaderValue,
  type GatewayVirtualModelRow,
  type GatewayVirtualModelStep,
  GatewayVirtualModelStoredStepsSchema,
} from "@/src/features/ai-gateway/types/gatewayVirtualModel";
import { auditLog } from "@/src/features/audit-logs/auditLog";
import type { OrgAuthedContext } from "@/src/server/api/trpc";
import {
  type GatewayVirtualModelRecord,
  GatewayVirtualModelRepository,
} from "./gatewayVirtualModelRepository";

const DUPLICATE_SLUG_MESSAGE = "A virtual model with this slug already exists";
const utf8Encoder = new TextEncoder();

type ConnectionLookup = Map<
  string,
  {
    id: string;
    name: string;
    provider: GatewayVirtualModelRow["steps"][number]["targets"][number]["provider"];
    status: "ENABLED" | "DISABLED" | "ERROR";
  }
>;

export class GatewayVirtualModelService {
  private readonly repository: GatewayVirtualModelRepository;

  constructor(private readonly prisma: PrismaClient) {
    this.repository = new GatewayVirtualModelRepository(prisma);
  }

  /** Strips empty sections, trims/lowercases header names, and deduplicates lists. */
  static normalizeConfig(
    config: GatewayVirtualModelConfig | undefined,
  ): GatewayVirtualModelConfig | undefined {
    if (!config) return undefined;

    const overrideParams =
      config.overrideParams && Object.keys(config.overrideParams).length > 0
        ? config.overrideParams
        : undefined;
    const dropParams = normalizeUniqueStrings(config.dropParams, false);
    const headers = normalizeHeaderConfig(config.headers);

    const normalized: GatewayVirtualModelConfig = {
      ...(overrideParams ? { overrideParams } : {}),
      ...(dropParams && dropParams.length > 0 ? { dropParams } : {}),
      ...(config.timeoutMs !== undefined
        ? { timeoutMs: config.timeoutMs }
        : {}),
      ...(config.retries !== undefined && config.retries > 0
        ? { retries: config.retries }
        : {}),
      ...(headers ? { headers } : {}),
    };

    return Object.keys(normalized).length > 0 ? normalized : undefined;
  }

  async list(params: {
    organizationId: string;
    searchQuery?: string;
    page: number;
    limit: number;
  }): Promise<{ virtualModels: GatewayVirtualModelRow[]; totalCount: number }> {
    const [[records, totalCount], connections] = await Promise.all([
      this.repository.findPage(params),
      this.prisma.gatewayAiConnection.findMany({
        where: { organizationId: params.organizationId },
        select: { id: true, name: true, provider: true, status: true },
      }),
    ]);

    const connectionById: ConnectionLookup = new Map(
      connections.map((connection) => [connection.id, connection]),
    );

    return {
      virtualModels: records.map((record) =>
        toVirtualModelRow(record, connectionById),
      ),
      totalCount,
    };
  }

  async create(params: {
    organizationId: string;
    slug: string;
    steps: GatewayVirtualModelStep[];
    session: OrgAuthedContext["session"];
  }): Promise<GatewayVirtualModelRow> {
    const storedSteps = prepareStepsForStorage(params.steps, undefined);
    this.assertTotalConfigSize(storedSteps);
    const [existingCount, connectionById] = await Promise.all([
      this.repository.countByOrganization(params.organizationId),
      this.verifyConnectionsBelongToOrganization(
        params.organizationId,
        storedSteps,
      ),
    ]);
    if (existingCount >= GATEWAY_VIRTUAL_MODEL_MAX_PER_ORGANIZATION) {
      throw new InvalidRequestError(
        `Organizations can have at most ${GATEWAY_VIRTUAL_MODEL_MAX_PER_ORGANIZATION} virtual models`,
      );
    }
    await this.assertSharedApiFormat(
      params.organizationId,
      storedSteps,
      connectionById,
    );

    let created: GatewayVirtualModelRecord;
    try {
      created = await this.repository.create({
        organizationId: params.organizationId,
        slug: params.slug,
        steps: storedSteps as unknown as Prisma.InputJsonValue,
        createdBy: params.session.user.id,
      });
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new LangfuseConflictError(DUPLICATE_SLUG_MESSAGE);
      }
      throw error;
    }

    await invalidateGatewayResolveCacheForOrganization(params.organizationId);
    await auditLog({
      session: params.session,
      orgId: params.organizationId,
      resourceType: "gatewayVirtualModel",
      resourceId: created.id,
      action: "create",
      after: {
        slug: created.slug,
        steps: sanitizeStepsForClient(storedSteps),
      },
    });

    return toVirtualModelRow(created, connectionById);
  }

  async update(params: {
    organizationId: string;
    id: string;
    slug: string;
    steps: GatewayVirtualModelStep[];
    session: OrgAuthedContext["session"];
  }): Promise<GatewayVirtualModelRow> {
    const [existing, connectionById] = await Promise.all([
      this.repository.findById({
        organizationId: params.organizationId,
        id: params.id,
      }),
      this.verifyConnectionsBelongToOrganization(
        params.organizationId,
        params.steps,
      ),
    ]);
    if (!existing) {
      throw new LangfuseNotFoundError("Virtual model not found");
    }
    const existingStoredSteps =
      GatewayVirtualModelStoredStepsSchema.safeParse(existing.steps).data ?? [];
    const storedSteps = prepareStepsForStorage(
      params.steps,
      existingStoredSteps,
    );
    this.assertTotalConfigSize(storedSteps);
    await this.assertSharedApiFormat(
      params.organizationId,
      storedSteps,
      connectionById,
    );

    let updated: GatewayVirtualModelRecord;
    try {
      updated = await this.repository.update({
        id: existing.id,
        slug: params.slug,
        steps: storedSteps as unknown as Prisma.InputJsonValue,
      });
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new LangfuseConflictError(DUPLICATE_SLUG_MESSAGE);
      }
      throw error;
    }

    await invalidateGatewayResolveCacheForOrganization(params.organizationId);
    await auditLog({
      session: params.session,
      orgId: params.organizationId,
      resourceType: "gatewayVirtualModel",
      resourceId: updated.id,
      action: "update",
      before: {
        slug: existing.slug,
        steps: sanitizeStepsForClient(existingStoredSteps),
      },
      after: {
        slug: updated.slug,
        steps: sanitizeStepsForClient(storedSteps),
      },
    });

    return toVirtualModelRow(updated, connectionById);
  }

  async delete(params: {
    organizationId: string;
    id: string;
    session: OrgAuthedContext["session"];
  }): Promise<{ deletedId: string }> {
    const existing = await this.repository.findById({
      organizationId: params.organizationId,
      id: params.id,
    });
    if (!existing) {
      throw new LangfuseNotFoundError("Virtual model not found");
    }

    await this.repository.delete(existing.id);
    await invalidateGatewayResolveCacheForOrganization(params.organizationId);
    const existingStoredSteps =
      GatewayVirtualModelStoredStepsSchema.safeParse(existing.steps).data ?? [];
    await auditLog({
      session: params.session,
      orgId: params.organizationId,
      resourceType: "gatewayVirtualModel",
      resourceId: existing.id,
      action: "delete",
      before: {
        slug: existing.slug,
        steps: sanitizeStepsForClient(existingStoredSteps),
      },
    });

    return { deletedId: existing.id };
  }

  private assertTotalConfigSize(steps: GatewayVirtualModelStep[]) {
    let totalBytes = 0;
    for (const step of steps) {
      for (const target of step.targets) {
        if (!target.config) continue;
        totalBytes += utf8Encoder.encode(
          JSON.stringify(target.config),
        ).byteLength;
        if (totalBytes > GATEWAY_VIRTUAL_MODEL_MAX_TOTAL_CONFIG_JSON_BYTES) {
          throw new InvalidRequestError(
            `Combined request configuration across all targets must be at most ${GATEWAY_VIRTUAL_MODEL_MAX_TOTAL_CONFIG_JSON_BYTES} bytes`,
          );
        }
      }
    }
  }

  private async verifyConnectionsBelongToOrganization(
    organizationId: string,
    steps: GatewayVirtualModelStep[],
  ): Promise<ConnectionLookup> {
    const connectionIds = [
      ...new Set(
        steps.flatMap((step) =>
          step.targets.map((target) => target.connectionId),
        ),
      ),
    ];
    const connections = await this.prisma.gatewayAiConnection.findMany({
      where: {
        organizationId,
        id: { in: connectionIds },
      },
      select: { id: true, name: true, provider: true, status: true },
    });
    if (connections.length !== connectionIds.length) {
      throw new InvalidRequestError(
        "One or more selected connections do not belong to this organization",
      );
    }
    return new Map(
      connections.map((connection) => [connection.id, connection]),
    );
  }
  private async assertSharedApiFormat(
    organizationId: string,
    steps: GatewayVirtualModelStep[],
    connectionById: ConnectionLookup,
  ) {
    const catalogConnectionIds = [...connectionById.values()]
      .filter((connection) =>
        Boolean(
          connection.provider &&
          providerReportsModelApiFormatsInCatalog(connection.provider),
        ),
      )
      .map((connection) => connection.id);

    const catalogFormatsByTarget = new Map<
      string,
      readonly GatewayApiFormat[]
    >();
    const catalogAvailableConnections = new Set<string>();
    if (catalogConnectionIds.length > 0) {
      const catalogService = new GatewayModelCatalogService(this.prisma);
      const catalogs = await Promise.all(
        catalogConnectionIds.map(async (connectionId) => {
          try {
            return await catalogService.getModelCatalog({
              organizationId,
              connectionId,
            });
          } catch {
            return null;
          }
        }),
      );
      for (const catalog of catalogs) {
        if (!catalog?.success || catalog.catalogUnavailable) continue;
        catalogAvailableConnections.add(catalog.connectionId);
        for (const model of catalog.models) {
          if (model.apiFormats && model.apiFormats.length > 0) {
            catalogFormatsByTarget.set(
              formatVirtualModelTargetValue(catalog.connectionId, model.id),
              model.apiFormats,
            );
          }
        }
      }
    }

    const targetFormatLists = steps.flatMap((step) =>
      step.targets.flatMap((target) => {
        const connection = connectionById.get(target.connectionId);
        if (!connection?.provider) return [];
        return [
          getServerVirtualModelTargetApiFormats({
            provider: connection.provider,
            modelId: target.model,
            reportedFormats: catalogFormatsByTarget.get(
              formatVirtualModelTargetValue(connection.id, target.model),
            ),
            catalogAvailable: catalogAvailableConnections.has(connection.id),
          }),
        ];
      }),
    );
    const shared = intersectGatewayApiFormats(targetFormatLists);
    if (shared !== null && shared.length === 0) {
      throw new InvalidRequestError(
        "All models in a virtual model must support at least one common API format",
      );
    }
  }
}

function prepareStepsForStorage(
  steps: GatewayVirtualModelStep[],
  existingSteps: readonly GatewayVirtualModelStep[] | undefined,
): GatewayVirtualModelStep[] {
  // Index previously stored headers by stable `(target.id, connectionId, model)`
  // so reordering, inserting, or deleting steps always matches each target to
  // its own stored secret while preventing silent carryover on destination changes.
  // For legacy rows without a target id, fall back only when `(connectionId, model)`
  // is unique across all stored steps.
  const existingByIdAndTarget = new Map<
    string,
    Map<string, GatewayVirtualModelHeaderValue>
  >();
  const existingByUniqueTarget = new Map<
    string,
    Map<string, GatewayVirtualModelHeaderValue> | "ambiguous"
  >();
  for (const step of existingSteps ?? []) {
    for (const target of step.targets) {
      const set = target.config?.headers?.set;
      if (!set) continue;
      const model = target.model.trim();
      const targetKey = `${target.connectionId}\0${model}`;
      const headerMap = new Map<string, GatewayVirtualModelHeaderValue>();
      for (const [name, headerObj] of Object.entries(set)) {
        headerMap.set(name.trim().toLowerCase(), headerObj);
      }
      if (target.id) {
        existingByIdAndTarget.set(`${target.id}\0${targetKey}`, headerMap);
      }
      existingByUniqueTarget.set(
        targetKey,
        existingByUniqueTarget.has(targetKey) ? "ambiguous" : headerMap,
      );
    }
  }

  return steps.map((step) => ({
    strategy: step.strategy,
    targets: step.targets.map((target) => {
      const model = target.model.trim();
      const targetKey = `${target.connectionId}\0${model}`;
      const normalizedConfig = GatewayVirtualModelService.normalizeConfig(
        target.config,
      );
      let existingHeaders:
        | ReadonlyMap<string, GatewayVirtualModelHeaderValue>
        | undefined;
      if (target.id) {
        existingHeaders = existingByIdAndTarget.get(
          `${target.id}\0${targetKey}`,
        );
      } else {
        const uniqueMatch = existingByUniqueTarget.get(targetKey);
        if (uniqueMatch && uniqueMatch !== "ambiguous") {
          existingHeaders = uniqueMatch;
        }
      }
      const storedConfig = encryptConfigHeadersForStorage(
        normalizedConfig,
        existingHeaders,
      );
      return {
        id: target.id ?? randomUUID(),
        connectionId: target.connectionId,
        model,
        weight: step.targets.length === 1 ? 100 : target.weight,
        ...(storedConfig ? { config: storedConfig } : {}),
      };
    }),
  }));
}

function encryptConfigHeadersForStorage(
  config: GatewayVirtualModelConfig | undefined,
  existingHeaders:
    | ReadonlyMap<string, GatewayVirtualModelHeaderValue>
    | undefined,
): GatewayVirtualModelConfig | undefined {
  if (!config?.headers?.set) return config;

  const storedSet: Record<string, GatewayVirtualModelHeaderValue> = {};
  const toEncrypt: Record<string, GatewayVirtualModelHeaderValue> = {};

  for (const [name, headerObj] of Object.entries(config.headers.set)) {
    if (!headerObj.secret) {
      storedSet[name] = { secret: false, value: headerObj.value };
      continue;
    }

    if (headerObj.value === "") {
      const existingHeader = existingHeaders?.get(name);
      if (existingHeader?.secret) {
        storedSet[name] = existingHeader;
        continue;
      }
      if (existingHeader && !existingHeader.secret) {
        throw new InvalidRequestError(
          `Header "${name}" secret status can only be changed when providing a value`,
        );
      }
      throw new InvalidRequestError(`Secret header "${name}" requires a value`);
    }

    toEncrypt[name] = { secret: true, value: headerObj.value };
  }

  if (Object.keys(toEncrypt).length > 0) {
    Object.assign(storedSet, encryptSecretHeaders(toEncrypt));
  }

  return {
    ...config,
    headers: {
      ...config.headers,
      set: storedSet,
    },
  };
}

/** Allowlist sanitizer used on every client read path and audit log payload. */
function sanitizeConfigForClient(
  config: GatewayVirtualModelConfig | undefined,
): GatewayVirtualModelConfig | undefined {
  const normalized = GatewayVirtualModelService.normalizeConfig(config);
  if (!normalized) return undefined;

  let safeHeaders: GatewayVirtualModelHeaderConfig | undefined;
  if (normalized.headers) {
    const safeSet = normalized.headers.set
      ? Object.fromEntries(
          Object.entries(normalized.headers.set).map(([name, headerObj]) => [
            name,
            headerObj.secret
              ? { secret: true, value: "" }
              : { secret: false, value: headerObj.value },
          ]),
        )
      : undefined;
    safeHeaders = {
      ...(safeSet && Object.keys(safeSet).length > 0 ? { set: safeSet } : {}),
      ...(normalized.headers.remove && normalized.headers.remove.length > 0
        ? { remove: normalized.headers.remove }
        : {}),
    };
  }

  return {
    ...(normalized.overrideParams
      ? { overrideParams: normalized.overrideParams }
      : {}),
    ...(normalized.dropParams ? { dropParams: normalized.dropParams } : {}),
    ...(normalized.timeoutMs !== undefined
      ? { timeoutMs: normalized.timeoutMs }
      : {}),
    ...(normalized.retries !== undefined && normalized.retries > 0
      ? { retries: normalized.retries }
      : {}),
    ...(safeHeaders && Object.keys(safeHeaders).length > 0
      ? { headers: safeHeaders }
      : {}),
  };
}

function sanitizeStepsForClient(
  steps: readonly GatewayVirtualModelStep[],
): GatewayVirtualModelStep[] {
  return steps.map((step) => ({
    strategy: step.strategy,
    targets: step.targets.map((target) => {
      const safeConfig = sanitizeConfigForClient(target.config);
      return {
        ...(target.id ? { id: target.id } : {}),
        connectionId: target.connectionId,
        model: target.model,
        weight: target.weight,
        ...(safeConfig ? { config: safeConfig } : {}),
      };
    }),
  }));
}

function toVirtualModelRow(
  record: GatewayVirtualModelRecord,
  connectionById: ConnectionLookup,
): GatewayVirtualModelRow {
  const steps =
    GatewayVirtualModelStoredStepsSchema.safeParse(record.steps).data ?? [];
  return {
    id: record.id,
    slug: record.slug,
    fullSlug: formatGatewayModelSlug(
      GATEWAY_VIRTUAL_MODEL_NAMESPACE,
      record.slug,
    ),
    steps: steps.map((step) => ({
      strategy: step.strategy,
      targets: step.targets.map((target) => {
        const connection = connectionById.get(target.connectionId);
        const targetConfig = sanitizeConfigForClient(target.config);
        return {
          ...(target.id ? { id: target.id } : {}),
          connectionId: target.connectionId,
          connectionName: connection?.name ?? null,
          provider: connection?.provider ?? null,
          connectionStatus: connection?.status ?? null,
          model: target.model,
          weight: target.weight,
          ...(targetConfig ? { config: targetConfig } : {}),
        };
      }),
    })),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

function normalizeHeaderConfig(
  headers: GatewayVirtualModelHeaderConfig | undefined,
): GatewayVirtualModelHeaderConfig | undefined {
  if (!headers) return undefined;

  const setEntries = Object.entries(headers.set ?? {}).map(
    ([name, value]) => [name.trim().toLowerCase(), value] as const,
  );
  const set =
    setEntries.length > 0 ? Object.fromEntries(setEntries) : undefined;
  const remove = normalizeUniqueStrings(headers.remove, true);

  const normalized: GatewayVirtualModelHeaderConfig = {
    ...(set ? { set } : {}),
    ...(remove && remove.length > 0 ? { remove } : {}),
  };

  return Object.keys(normalized).length > 0 ? normalized : undefined;
}

function normalizeUniqueStrings(
  values: readonly string[] | undefined,
  lowercase: boolean,
): string[] | undefined {
  if (!values || values.length === 0) return undefined;
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of values) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const normalized = lowercase ? trimmed.toLowerCase() : trimmed;
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    result.push(normalized);
  }
  return result.length > 0 ? result : undefined;
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  );
}
