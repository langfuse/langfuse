import { randomUUID } from "crypto";
import type { Session } from "next-auth";
import { appRouter } from "@/src/server/api/root";
import { createInnerTRPCContext } from "@/src/server/api/trpc";
import { LLMAdapter } from "@langfuse/shared";
import { prisma } from "@langfuse/shared/src/db";
import { encrypt } from "@langfuse/shared/encryption";
import { createOrgProjectAndApiKey } from "@langfuse/shared/src/server";
import { createSession } from "@/src/__tests__/fixtures/session-factory";

const memberSession = (params: {
  orgId: string;
  projectId: string;
  orgRole: "OWNER" | "ADMIN" | "MEMBER" | "VIEWER";
  projectRole: "ADMIN" | "MEMBER" | "VIEWER";
}): Session =>
  createSession({
    user: { id: randomUUID(), name: "LLM connection test user" },
    organizations: [
      {
        id: params.orgId,
        role: params.orgRole,
        projects: [
          {
            id: params.projectId,
            role: params.projectRole,
            retentionDays: null,
          },
        ],
      },
    ],
  });

const createCaller = (session: Session) => {
  const ctx = createInnerTRPCContext({ session, headers: {} });
  return appRouter.createCaller({ ...ctx, prisma });
};

describe("organization LLM connections", () => {
  it("lets an owner manage a connection without exposing its secret", async () => {
    const setup = await createOrgProjectAndApiKey();
    const caller = createCaller(
      memberSession({
        orgId: setup.orgId,
        projectId: setup.projectId,
        orgRole: "OWNER",
        projectRole: "ADMIN",
      }),
    );

    const created = await caller.organizationLlmApiKey.create({
      orgId: setup.orgId,
      provider: "openai",
      adapter: LLMAdapter.OpenAI,
      secretKey: "sk-organization-test",
    });
    expect(created).not.toHaveProperty("secretKey");

    const result = await caller.organizationLlmApiKey.all({
      orgId: setup.orgId,
    });
    expect(result.data).toHaveLength(1);
    expect(result.data[0]).toMatchObject({
      id: created.id,
      organizationId: setup.orgId,
      scope: "organization",
      provider: "openai",
    });
    expect(result.data[0]).not.toHaveProperty("secretKey");
    expect(result.data[0]).not.toHaveProperty("extraHeaders");
  });

  it("rejects an incompatible organization connection without blocking edits to an existing mismatch", async () => {
    const setup = await createOrgProjectAndApiKey();
    const caller = createCaller(
      memberSession({
        orgId: setup.orgId,
        projectId: setup.projectId,
        orgRole: "OWNER",
        projectRole: "ADMIN",
      }),
    );
    const provider = `incompatible-organization-connection-${randomUUID()}`;
    await prisma.llmApiKeys.create({
      data: {
        projectId: setup.projectId,
        provider,
        adapter: LLMAdapter.Anthropic,
        secretKey: "encrypted-project-secret",
        displaySecretKey: "...cret",
      },
    });

    await expect(
      caller.organizationLlmApiKey.create({
        orgId: setup.orgId,
        provider,
        adapter: LLMAdapter.OpenAI,
        secretKey: "organization-secret",
      }),
    ).rejects.toThrow(
      "Project and organization connections with the same provider name must use the same adapter.",
    );

    const incompatibleOrganizationConnection = await prisma.llmApiKeys.create({
      data: {
        organizationId: setup.orgId,
        provider,
        adapter: LLMAdapter.OpenAI,
        secretKey: "encrypted-organization-secret",
        displaySecretKey: "...cret",
      },
    });
    await expect(
      caller.organizationLlmApiKey.update({
        id: incompatibleOrganizationConnection.id,
        orgId: setup.orgId,
        provider,
        adapter: LLMAdapter.OpenAI,
        customModels: ["gpt-5"],
      }),
    ).resolves.toMatchObject({
      id: incompatibleOrganizationConnection.id,
      customModels: ["gpt-5"],
    });
  });

  it("lets a project viewer read inherited metadata but not organization settings", async () => {
    const setup = await createOrgProjectAndApiKey();
    await prisma.llmApiKeys.create({
      data: {
        organizationId: setup.orgId,
        provider: "anthropic",
        adapter: LLMAdapter.Anthropic,
        secretKey: "encrypted-test-value",
        displaySecretKey: "...test",
      },
    });
    const caller = createCaller(
      memberSession({
        orgId: setup.orgId,
        projectId: setup.projectId,
        orgRole: "MEMBER",
        projectRole: "VIEWER",
      }),
    );

    await expect(
      caller.organizationLlmApiKey.all({ orgId: setup.orgId }),
    ).rejects.toThrow("does not have access");

    const inherited = await caller.llmApiKey.inherited({
      projectId: setup.projectId,
    });
    expect(inherited).toEqual([
      expect.objectContaining({
        provider: "anthropic",
        organizationId: setup.orgId,
        overriddenByProject: false,
      }),
    ]);
    expect(inherited[0]).not.toHaveProperty("secretKey");
  });

  it("does not list an organization connection overridden by a project decision model", async () => {
    const setup = await createOrgProjectAndApiKey();
    await prisma.llmApiKeys.createMany({
      data: [
        {
          organizationId: setup.orgId,
          provider: "shared-provider",
          adapter: LLMAdapter.OpenAI,
          secretKey: "encrypted-organization-openai",
          displaySecretKey: "...open",
        },
        {
          projectId: setup.projectId,
          provider: "shared-provider",
          adapter: LLMAdapter.TypeSafe,
          secretKey: "encrypted-project-typesafe",
          displaySecretKey: "...safe",
        },
      ],
    });
    const caller = createCaller(
      memberSession({
        orgId: setup.orgId,
        projectId: setup.projectId,
        orgRole: "MEMBER",
        projectRole: "VIEWER",
      }),
    );

    const effective = await caller.llmApiKey.effective({
      projectId: setup.projectId,
    });

    expect(effective.data).toEqual([]);
  });

  it("rejects organization access across tenants", async () => {
    const [ownSetup, otherSetup] = await Promise.all([
      createOrgProjectAndApiKey(),
      createOrgProjectAndApiKey(),
    ]);
    const caller = createCaller(
      memberSession({
        orgId: ownSetup.orgId,
        projectId: ownSetup.projectId,
        orgRole: "OWNER",
        projectRole: "ADMIN",
      }),
    );

    await expect(
      caller.organizationLlmApiKey.all({ orgId: otherSetup.orgId }),
    ).rejects.toThrow("not a member of this organization");
  });

  it("does not list models with another organization's connection", async () => {
    const [ownSetup, foreignSetup] = await Promise.all([
      createOrgProjectAndApiKey(),
      createOrgProjectAndApiKey(),
    ]);
    const foreignConnection = await prisma.llmApiKeys.create({
      data: {
        organizationId: foreignSetup.orgId,
        provider: "openai",
        adapter: LLMAdapter.OpenAI,
        secretKey: encrypt("sk-foreign"),
        displaySecretKey: "...eign",
        baseURL: "https://example.com/gateway/v1",
      },
    });
    const caller = createCaller(
      memberSession({
        orgId: ownSetup.orgId,
        projectId: ownSetup.projectId,
        orgRole: "OWNER",
        projectRole: "ADMIN",
      }),
    );
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    try {
      await expect(
        caller.organizationLlmApiKey.discoveredModels({
          orgId: ownSetup.orgId,
          id: foreignConnection.id,
        }),
      ).rejects.toMatchObject({
        code: "NOT_FOUND",
        message: "LLM connection not found",
      });
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
