import type { Prisma, PrismaClient } from "@langfuse/shared/src/db";
import { escapeSqlLikePattern } from "@langfuse/shared/src/server";

import {
  GATEWAY_VIRTUAL_MODEL_MAX_PER_ORGANIZATION,
  GATEWAY_VIRTUAL_MODEL_PREFIX,
} from "@/src/features/ai-gateway/constants/gatewayVirtualModels";

type DbClient = PrismaClient | Prisma.TransactionClient;

const virtualModelSelect = {
  id: true,
  organizationId: true,
  slug: true,
  steps: true,
  config: true,
  createdBy: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.GatewayVirtualModelSelect;

export type GatewayVirtualModelRecord = Prisma.GatewayVirtualModelGetPayload<{
  select: typeof virtualModelSelect;
}>;

export class GatewayVirtualModelRepository {
  constructor(private readonly db: DbClient) {}

  findPage(params: {
    organizationId: string;
    searchQuery?: string;
    page: number;
    limit: number;
  }): Promise<[GatewayVirtualModelRecord[], number]> {
    const normalizedSearch = params.searchQuery
      ?.toLowerCase()
      .startsWith(GATEWAY_VIRTUAL_MODEL_PREFIX)
      ? params.searchQuery.slice(GATEWAY_VIRTUAL_MODEL_PREFIX.length)
      : params.searchQuery;
    const where: Prisma.GatewayVirtualModelWhereInput = {
      organizationId: params.organizationId,
      ...(normalizedSearch
        ? {
            slug: {
              contains: escapeSqlLikePattern(normalizedSearch),
              mode: "insensitive",
            },
          }
        : {}),
    };
    return Promise.all([
      this.db.gatewayVirtualModel.findMany({
        where,
        select: virtualModelSelect,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: params.page * params.limit,
        take: params.limit,
      }),
      this.db.gatewayVirtualModel.count({ where }),
    ]);
  }

  findAllForOrganization(
    organizationId: string,
  ): Promise<GatewayVirtualModelRecord[]> {
    return this.db.gatewayVirtualModel.findMany({
      where: { organizationId },
      select: virtualModelSelect,
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: GATEWAY_VIRTUAL_MODEL_MAX_PER_ORGANIZATION,
    });
  }

  findById(params: {
    organizationId: string;
    id: string;
  }): Promise<GatewayVirtualModelRecord | null> {
    return this.db.gatewayVirtualModel.findFirst({
      where: { id: params.id, organizationId: params.organizationId },
      select: virtualModelSelect,
    });
  }

  countByOrganization(organizationId: string): Promise<number> {
    return this.db.gatewayVirtualModel.count({ where: { organizationId } });
  }

  create(params: {
    organizationId: string;
    slug: string;
    steps: Prisma.InputJsonValue;
    config?: Prisma.InputJsonValue | Prisma.NullableJsonNullValueInput;
    createdBy: string | null;
  }): Promise<GatewayVirtualModelRecord> {
    return this.db.gatewayVirtualModel.create({
      data: {
        organizationId: params.organizationId,
        slug: params.slug,
        steps: params.steps,
        ...(params.config !== undefined ? { config: params.config } : {}),
        createdBy: params.createdBy,
      },
      select: virtualModelSelect,
    });
  }

  update(params: {
    id: string;
    slug: string;
    steps: Prisma.InputJsonValue;
    config?: Prisma.InputJsonValue | Prisma.NullableJsonNullValueInput;
  }): Promise<GatewayVirtualModelRecord> {
    return this.db.gatewayVirtualModel.update({
      where: { id: params.id },
      data: {
        slug: params.slug,
        steps: params.steps,
        ...(params.config !== undefined ? { config: params.config } : {}),
      },
      select: virtualModelSelect,
    });
  }

  delete(id: string): Promise<GatewayVirtualModelRecord> {
    return this.db.gatewayVirtualModel.delete({
      where: { id },
      select: virtualModelSelect,
    });
  }
}
