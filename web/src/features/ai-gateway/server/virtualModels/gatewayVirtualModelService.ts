import {
  InvalidRequestError,
  LangfuseConflictError,
  LangfuseNotFoundError,
} from "@langfuse/shared";
import { Prisma, type PrismaClient } from "@langfuse/shared/src/db";

import {
  GATEWAY_VIRTUAL_MODEL_MAX_PER_ORGANIZATION,
  GATEWAY_VIRTUAL_MODEL_NAMESPACE,
} from "@/src/features/ai-gateway/constants/gatewayVirtualModels";
import { formatGatewayModelSlug } from "@/src/features/ai-gateway/fns/formatGatewayModelSlug";
import { formatVirtualModelTargetValue } from "@/src/features/ai-gateway/fns/virtualModels/formatVirtualModelTargetValue";
import { intersectGatewayApiFormats } from "@/src/features/ai-gateway/fns/virtualModels/intersectGatewayApiFormats";
import { mergeVirtualModelConfig } from "@/src/features/ai-gateway/fns/virtualModels/mergeVirtualModelConfig";
import { normalizeVirtualModelConfig } from "@/src/features/ai-gateway/fns/virtualModels/normalizeVirtualModelConfig";
import { GatewayModelCatalogService } from "@/src/features/ai-gateway/server/provider/models/gatewayModelCatalogService";
import type { GatewayApiFormat } from "@/src/features/ai-gateway/server/provider/registry";
import { invalidateGatewayResolveCacheForOrganization } from "@/src/features/ai-gateway/server/resolve/gatewayResolveCache";
import {
  getServerVirtualModelTargetApiFormats,
  providerReportsModelApiFormatsInCatalog,
} from "./getServerVirtualModelTargetApiFormats";
import {
  type GatewayVirtualModelConfig,
  GatewayVirtualModelConfigSchema,
  type GatewayVirtualModelRow,
  type GatewayVirtualModelStep,
  GatewayVirtualModelStepsSchema,
} from "@/src/features/ai-gateway/types/gatewayVirtualModel";
import { auditLog } from "@/src/features/audit-logs/auditLog";
import type { OrgAuthedContext } from "@/src/server/api/trpc";
import {
  type GatewayVirtualModelRecord,
  GatewayVirtualModelRepository,
} from "./gatewayVirtualModelRepository";

const DUPLICATE_SLUG_MESSAGE = "A virtual model with this slug already exists";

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
    config?: GatewayVirtualModelConfig;
    session: OrgAuthedContext["session"];
  }): Promise<GatewayVirtualModelRow> {
    const normalizedSteps = normalizeSteps(params.steps);
    const normalizedConfig = normalizeVirtualModelConfig(params.config);
    this.assertValidMergedConfigs(normalizedConfig, normalizedSteps);
    const [existingCount, connectionById] = await Promise.all([
      this.repository.countByOrganization(params.organizationId),
      this.verifyConnectionsBelongToOrganization(
        params.organizationId,
        normalizedSteps,
      ),
    ]);
    if (existingCount >= GATEWAY_VIRTUAL_MODEL_MAX_PER_ORGANIZATION) {
      throw new InvalidRequestError(
        `Organizations can have at most ${GATEWAY_VIRTUAL_MODEL_MAX_PER_ORGANIZATION} virtual models`,
      );
    }
    await this.assertSharedApiFormat(
      params.organizationId,
      normalizedSteps,
      connectionById,
    );

    let created: GatewayVirtualModelRecord;
    try {
      created = await this.repository.create({
        organizationId: params.organizationId,
        slug: params.slug,
        steps: normalizedSteps as unknown as Prisma.InputJsonValue,
        config: normalizedConfig
          ? (normalizedConfig as unknown as Prisma.InputJsonValue)
          : Prisma.DbNull,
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
        steps: normalizedSteps,
        ...(normalizedConfig ? { config: normalizedConfig } : {}),
      },
    });

    return toVirtualModelRow(created, connectionById);
  }

  async update(params: {
    organizationId: string;
    id: string;
    slug: string;
    steps: GatewayVirtualModelStep[];
    config?: GatewayVirtualModelConfig;
    session: OrgAuthedContext["session"];
  }): Promise<GatewayVirtualModelRow> {
    const normalizedSteps = normalizeSteps(params.steps);
    const normalizedConfig = normalizeVirtualModelConfig(params.config);
    this.assertValidMergedConfigs(normalizedConfig, normalizedSteps);
    const [existing, connectionById] = await Promise.all([
      this.repository.findById({
        organizationId: params.organizationId,
        id: params.id,
      }),
      this.verifyConnectionsBelongToOrganization(
        params.organizationId,
        normalizedSteps,
      ),
    ]);
    if (!existing) {
      throw new LangfuseNotFoundError("Virtual model not found");
    }
    await this.assertSharedApiFormat(
      params.organizationId,
      normalizedSteps,
      connectionById,
    );

    let updated: GatewayVirtualModelRecord;
    try {
      updated = await this.repository.update({
        id: existing.id,
        slug: params.slug,
        steps: normalizedSteps as unknown as Prisma.InputJsonValue,
        config: normalizedConfig
          ? (normalizedConfig as unknown as Prisma.InputJsonValue)
          : Prisma.DbNull,
      });
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new LangfuseConflictError(DUPLICATE_SLUG_MESSAGE);
      }
      throw error;
    }

    await invalidateGatewayResolveCacheForOrganization(params.organizationId);
    const existingConfig = parseStoredConfig(existing.config);
    await auditLog({
      session: params.session,
      orgId: params.organizationId,
      resourceType: "gatewayVirtualModel",
      resourceId: updated.id,
      action: "update",
      before: {
        slug: existing.slug,
        steps:
          GatewayVirtualModelStepsSchema.safeParse(existing.steps).data ?? [],
        ...(existingConfig ? { config: existingConfig } : {}),
      },
      after: {
        slug: updated.slug,
        steps: normalizedSteps,
        ...(normalizedConfig ? { config: normalizedConfig } : {}),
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
    const existingConfig = parseStoredConfig(existing.config);
    await auditLog({
      session: params.session,
      orgId: params.organizationId,
      resourceType: "gatewayVirtualModel",
      resourceId: existing.id,
      action: "delete",
      before: {
        slug: existing.slug,
        steps:
          GatewayVirtualModelStepsSchema.safeParse(existing.steps).data ?? [],
        ...(existingConfig ? { config: existingConfig } : {}),
      },
    });

    return { deletedId: existing.id };
  }

  private assertValidMergedConfigs(
    virtualModelConfig: GatewayVirtualModelConfig | undefined,
    steps: GatewayVirtualModelStep[],
  ) {
    for (const step of steps) {
      for (const target of step.targets) {
        const effective = mergeVirtualModelConfig(
          virtualModelConfig,
          target.config,
        );
        if (!effective) continue;
        const parsed = GatewayVirtualModelConfigSchema.safeParse(effective);
        if (!parsed.success) {
          throw new InvalidRequestError(
            parsed.error.issues[0]?.message ??
              "Combined virtual model and target configuration exceeds limits",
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

function normalizeSteps(
  steps: GatewayVirtualModelStep[],
): GatewayVirtualModelStep[] {
  return steps.map((step) => ({
    strategy: step.strategy,
    targets: step.targets.map((target) => {
      const normalizedConfig = normalizeVirtualModelConfig(target.config);
      return {
        connectionId: target.connectionId,
        model: target.model.trim(),
        weight: step.targets.length === 1 ? 100 : target.weight,
        ...(normalizedConfig ? { config: normalizedConfig } : {}),
      };
    }),
  }));
}

function parseStoredConfig(
  raw: unknown,
): GatewayVirtualModelConfig | undefined {
  if (raw == null) return undefined;
  const parsed = GatewayVirtualModelConfigSchema.safeParse(raw);
  return parsed.success ? normalizeVirtualModelConfig(parsed.data) : undefined;
}

function toVirtualModelRow(
  record: GatewayVirtualModelRecord,
  connectionById: ConnectionLookup,
): GatewayVirtualModelRow {
  const steps =
    GatewayVirtualModelStepsSchema.safeParse(record.steps).data ?? [];
  const config = parseStoredConfig(record.config);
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
        const targetConfig = normalizeVirtualModelConfig(target.config);
        return {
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
    ...(config ? { config } : {}),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  );
}
