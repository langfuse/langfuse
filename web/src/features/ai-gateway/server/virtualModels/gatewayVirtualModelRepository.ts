import type { Prisma, PrismaClient } from "@langfuse/shared/src/db";
import { escapeSqlLikePattern } from "@langfuse/shared/src/server";

import { GATEWAY_VIRTUAL_MODEL_MAX_PER_ORGANIZATION } from "@/src/features/ai-gateway/constants/gatewayVirtualModels";

type DbClient = PrismaClient | Prisma.TransactionClient;

const virtualModelSelect = {
  id: true,
  organizationId: true,
  slug: true,
  steps: true,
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
    const where: Prisma.GatewayVirtualModelWhereInput = {
      organizationId: params.organizationId,
      ...(params.searchQuery
        ? {
            slug: {
              contains: escapeSqlLikePattern(
                params.searchQuery.replace(/^router:/i, ""),
              ),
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

  findSummariesForOrganization(
    organizationId: string,
  ): Promise<Array<{ id: string; slug: string }>> {
    return this.db.gatewayVirtualModel.findMany({
      where: { organizationId },
      select: { id: true, slug: true },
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
    createdBy: string | null;
  }): Promise<GatewayVirtualModelRecord> {
    return this.db.gatewayVirtualModel.create({
      data: {
        organizationId: params.organizationId,
        slug: params.slug,
        steps: params.steps,
        createdBy: params.createdBy,
      },
      select: virtualModelSelect,
    });
  }

  update(params: {
    id: string;
    slug: string;
    steps: Prisma.InputJsonValue;
  }): Promise<GatewayVirtualModelRecord> {
    return this.db.gatewayVirtualModel.update({
      where: { id: params.id },
      data: {
        slug: params.slug,
        steps: params.steps,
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
