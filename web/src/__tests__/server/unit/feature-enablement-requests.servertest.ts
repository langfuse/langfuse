import type * as SharedServer from "@langfuse/shared/src/server";
import {
  ForbiddenError,
  InvalidRequestError,
  type PrismaClient,
  Role,
} from "@langfuse/shared";
import { organizationRoleAccessRights } from "@langfuse/shared/rbac";
import type { AuthedSession } from "@/src/server/api/trpc";

const {
  redisSetMock,
  redisDelMock,
  sendEmailMock,
  getSetupStatusMock,
  requireGatewayEnabledMock,
  captureEventMock,
} = vi.hoisted(() => ({
  redisSetMock: vi.fn(),
  redisDelMock: vi.fn(),
  sendEmailMock: vi.fn(),
  getSetupStatusMock: vi.fn(),
  requireGatewayEnabledMock: vi.fn(),
  captureEventMock: vi.fn(),
}));

vi.mock("@langfuse/shared/src/server", async (importOriginal) => {
  const original = await importOriginal<typeof SharedServer>();
  return {
    ...original,
    redis: {
      set: redisSetMock,
      del: redisDelMock,
    },
    sendFeatureEnablementRequestEmail: sendEmailMock,
  };
});

vi.mock("@/src/features/ai-gateway/server/availability", () => ({
  requireGatewayEnabledForOrganization: requireGatewayEnabledMock,
}));

vi.mock("@/src/features/ai-gateway/server/config/gatewayConfigService", () => ({
  GatewayConfigService: class {
    getSetupStatus = getSetupStatusMock;
  },
}));

vi.mock(
  "@/src/features/feature-enablement-requests/server/featureEnablementRequestEvents",
  () => ({
    captureFeatureEnablementRequested: captureEventMock,
  }),
);

import { FeatureEnablementRequestService } from "@/src/features/feature-enablement-requests/server/featureEnablementRequestService";

const ORG_ID = "org-1";

function createSession(params: {
  orgRole?: Role;
  projectAdmin?: boolean;
}): AuthedSession {
  const orgActions = params.orgRole
    ? organizationRoleAccessRights[params.orgRole]
    : [];
  const policies = [
    ...(orgActions.length > 0
      ? [
          {
            tenantId: `organization/${ORG_ID}` as const,
            resources: [`organization/${ORG_ID}` as const],
            actions: orgActions,
            effect: "ALLOW" as const,
            roleId: `role/${params.orgRole}` as const,
          },
        ]
      : []),
    ...(params.projectAdmin
      ? [
          {
            tenantId: `organization/${ORG_ID}` as const,
            resources: ["project/proj-1" as const],
            actions: ["organization:update", "gateway:manage", "gateway:read"],
            effect: "ALLOW" as const,
            roleId: "role/project-admin" as const,
          },
        ]
      : []),
  ];

  return {
    expires: "2099-01-01T00:00:00.000Z",
    policies: [policies],
    user: {
      id: "user-member",
      name: "Alice Member",
      email: "alice@example.com",
      organizations: [
        {
          id: ORG_ID,
          name: "Acme",
          role: params.orgRole ?? Role.NONE,
          plan: "cloud:pro",
          cloudConfig: undefined,
          metadata: {},
          projects: [],
          aiFeaturesEnabled: false,
        },
      ],
      admin: false,
      featureFlags: {},
      canCreateOrganizations: false,
    },
    environment: {
      enableExperimentalFeatures: false,
      selfHostedInstancePlan: null,
      aiGatewayDeployed: true,
      v4WriteMode: "events_only",
    },
  } as unknown as AuthedSession;
}

function createPrisma(adminEmails: string[]): PrismaClient {
  return {
    organizationMembership: {
      findMany: vi
        .fn()
        .mockResolvedValue(adminEmails.map((email) => ({ user: { email } }))),
    },
  } as unknown as PrismaClient;
}

describe("FeatureEnablementRequestService", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    redisSetMock.mockResolvedValue("OK");
    redisDelMock.mockResolvedValue(1);
    sendEmailMock.mockResolvedValue(true);
    getSetupStatusMock.mockResolvedValue({
      isConfigured: false,
      isRecording: false,
    });
  });

  it("emails org admins when a non-admin member requests AI Gateway setup", async () => {
    const prisma = createPrisma(["owner@example.com", "admin@example.com"]);
    const service = new FeatureEnablementRequestService(prisma);

    const result = await service.requestFromAdmins({
      session: createSession({ orgRole: Role.MEMBER }),
      orgId: ORG_ID,
      orgName: "Acme",
      featureKey: "aiGateway",
    });

    expect(result).toEqual({ status: "sent" });
    expect(redisSetMock).toHaveBeenCalledWith(
      `feature-enablement-request:aiGateway:${ORG_ID}`,
      "user-member",
      "EX",
      60 * 60 * 24,
      "NX",
    );
    expect(sendEmailMock).toHaveBeenCalledWith(
      expect.objectContaining({
        to: ["owner@example.com", "admin@example.com"],
        requesterName: "Alice Member",
        requesterEmail: "alice@example.com",
        featureName: "AI Gateway",
        actionVerb: "set up",
        actionLabel: "Set up AI Gateway",
        orgName: "Acme",
        settingsPath: `/organization/${ORG_ID}/ai-gateway`,
      }),
    );
    expect(captureEventMock).toHaveBeenCalledWith("user-member", {
      orgId: ORG_ID,
      feature: "aiGateway",
      status: "sent",
      isEmailSent: true,
    });
  });

  it("rate-limits AI Gateway setup requests to once per day per organization", async () => {
    redisSetMock.mockResolvedValue(null);
    const service = new FeatureEnablementRequestService(
      createPrisma(["owner@example.com"]),
    );

    const result = await service.requestFromAdmins({
      session: createSession({ orgRole: Role.AI_GATEWAY }),
      orgId: ORG_ID,
      orgName: "Acme",
      featureKey: "aiGateway",
    });

    expect(result).toEqual({ status: "already_requested" });
    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it("clears the daily rate-limit key when email delivery fails", async () => {
    sendEmailMock.mockResolvedValue(false);
    const service = new FeatureEnablementRequestService(
      createPrisma(["owner@example.com"]),
    );

    const result = await service.requestFromAdmins({
      session: createSession({ orgRole: Role.MEMBER }),
      orgId: ORG_ID,
      orgName: "Acme",
      featureKey: "aiGateway",
    });

    expect(result).toEqual({ status: "email_unavailable" });
    expect(redisDelMock).toHaveBeenCalledWith(
      `feature-enablement-request:aiGateway:${ORG_ID}`,
    );
  });

  it("rejects org admins and owners requesting AI Gateway setup", async () => {
    const service = new FeatureEnablementRequestService(
      createPrisma(["owner@example.com"]),
    );

    await expect(
      service.requestFromAdmins({
        session: createSession({ orgRole: Role.ADMIN }),
        orgId: ORG_ID,
        orgName: "Acme",
        featureKey: "aiGateway",
      }),
    ).rejects.toThrow(ForbiddenError);

    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it("uses organization roles only and ignores project-level roles", async () => {
    const service = new FeatureEnablementRequestService(
      createPrisma(["owner@example.com"]),
    );

    await expect(
      service.requestFromAdmins({
        session: createSession({ orgRole: Role.NONE, projectAdmin: true }),
        orgId: ORG_ID,
        orgName: "Acme",
        featureKey: "aiGateway",
      }),
    ).rejects.toThrow(/Forbidden/);

    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it("rejects AI Gateway setup requests when the gateway is already configured", async () => {
    getSetupStatusMock.mockResolvedValue({
      isConfigured: true,
      isRecording: true,
    });
    const service = new FeatureEnablementRequestService(
      createPrisma(["owner@example.com"]),
    );

    await expect(
      service.requestFromAdmins({
        session: createSession({ orgRole: Role.MEMBER }),
        orgId: ORG_ID,
        orgName: "Acme",
        featureKey: "aiGateway",
      }),
    ).rejects.toThrow(InvalidRequestError);

    expect(redisSetMock).not.toHaveBeenCalled();
    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it("keeps Halo enablement request email copy and settings path unchanged", async () => {
    const service = new FeatureEnablementRequestService(
      createPrisma(["owner@example.com"]),
    );

    const result = await service.requestFromAdmins({
      session: createSession({ orgRole: Role.MEMBER }),
      orgId: ORG_ID,
      orgName: "Acme",
      featureKey: "halo",
    });

    expect(result).toEqual({ status: "sent" });
    expect(sendEmailMock).toHaveBeenCalledWith(
      expect.objectContaining({
        featureName: "Langfuse Halo",
        actionVerb: "enable",
        settingName: "AI features",
        actionLabel: "Open organization settings",
        settingsPath: `/organization/${ORG_ID}/settings`,
      }),
    );
  });
});
