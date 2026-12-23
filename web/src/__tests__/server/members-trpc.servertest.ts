import { createSession } from "@/src/__tests__/fixtures/session-factory";
import { vi } from "vitest";
import { appRouter } from "@/src/server/api/root";
import { createInnerTRPCContext } from "@/src/server/api/trpc";
import { prisma } from "@langfuse/shared/src/db";
import {
  createOrgMembership,
  createProjectMembership,
} from "@langfuse/shared/memberships";
import { Role, type Plan, entitlementAccess } from "@langfuse/shared";
import { createApiKey } from "@langfuse/shared/src/server";
import { OrganizationId, SystemRoleId, UserId } from "@langfuse/shared/rbac";
import { env } from "@/src/env.mjs";
import { createProjectMembershipsOnSignup } from "@/src/features/auth/lib/createProjectMembershipsOnSignup";
import { MAX_MEMBER_INVITES_PER_REQUEST } from "@/src/features/rbac/constants/memberInvites";

import { v4 as uuidv4 } from "uuid";
import type * as SharedServer from "@langfuse/shared/src/server";
import type * as MultiTenantSsoUtils from "@/src/ee/features/multi-tenant-sso/utils";
import type * as AuditLogModule from "@/src/features/audit-logs/auditLog";

const SSO_ENFORCED_DOMAIN = "sso-enforced.test";

const { sendMembershipInvitationEmail, captureMock } = vi.hoisted(() => ({
  sendMembershipInvitationEmail: vi.fn(async () => {}),
  captureMock: vi.fn(),
}));

// cloud_signup_complete's own client and the shared one both record here
vi.mock("@/src/features/posthog-analytics/ServerPosthog", () => ({
  ServerPosthog: class {
    capture = captureMock;
    shutdown = async () => {};
  },
  getServerPosthog: () => ({ capture: captureMock }),
}));

vi.mock("@langfuse/shared/src/server", async (importOriginal) => ({
  ...(await importOriginal<typeof SharedServer>()),
  sendMembershipInvitationEmail,
}));

const { failNextAuditLog } = vi.hoisted(() => ({
  failNextAuditLog: { current: false },
}));

vi.mock("@/src/features/audit-logs/auditLog", async (importOriginal) => {
  const actual = await importOriginal<typeof AuditLogModule>();
  return {
    ...actual,
    auditLog: async (...args: Parameters<typeof actual.auditLog>) => {
      if (failNextAuditLog.current) {
        failNextAuditLog.current = false;
        throw new Error("audit log down");
      }
      return actual.auditLog(...args);
    },
  };
});

vi.mock("@/src/ee/features/multi-tenant-sso/utils", async (importOriginal) => ({
  ...(await importOriginal<typeof MultiTenantSsoUtils>()),
  getSsoAuthProviderIdForDomain: async (domain: string) =>
    domain === SSO_ENFORCED_DOMAIN ? `${SSO_ENFORCED_DOMAIN}.okta` : null,
}));

async function createTestOrg(plan: Plan) {
  const orgId = uuidv4();
  const projectId = uuidv4();

  const org = await prisma.organization.create({
    data: {
      id: orgId,
      name: `Test Org ${orgId.substring(0, 8)}`,
    },
  });

  const project = await prisma.project.create({
    data: {
      id: projectId,
      name: `Test Project ${projectId.substring(0, 8)}`,
      orgId: org.id,
    },
  });

  // Create a user who will be the owner/admin making requests
  const ownerUser = await prisma.user.create({
    data: {
      id: uuidv4(),
      email: `owner-${uuidv4().substring(0, 8)}@test.com`,
      name: "Test Owner",
    },
  });

  // Create owner's org membership
  await createOrgMembership(prisma, {
    userId: ownerUser.id,
    orgId: org.id,
    role: Role.OWNER,
  });

  return { org, project, ownerUser, plan };
}

function memberSession(
  ownerUser: { id: string; email: string | null; name: string | null },
  org: { id: string; name: string },
  project: { id: string; name: string },
  plan: Plan,
  roles: { orgRole?: Role; projectRole?: Role } = {},
) {
  const orgRole = roles.orgRole ?? Role.OWNER;
  const projectRole = roles.projectRole ?? Role.OWNER;

  return createSession({
    user: {
      id: ownerUser.id,
      email: ownerUser.email,
      name: ownerUser.name,
    },
    organizations: [
      {
        id: org.id,
        name: org.name,
        role: orgRole,
        plan: plan,
        aiTelemetryEnabled: true,
        projects: [
          {
            id: project.id,
            role: projectRole,
            name: project.name,
          },
        ],
      },
    ],
    environment: {
      selfHostedInstancePlan: plan,
    },
  });
}

async function prepare(plan: Plan) {
  const { org, project, ownerUser } = await createTestOrg(plan);

  const session = memberSession(ownerUser, org, project, plan);
  const ctx = createInnerTRPCContext({ session, headers: {} });
  const caller = appRouter.createCaller({ ...ctx, prisma });

  return { org, project, ownerUser, session, ctx, caller };
}

async function createTestUser() {
  return prisma.user.create({
    data: {
      id: uuidv4(),
      email: `test-user-${uuidv4().substring(0, 8)}@test.com`,
      name: `Test User ${uuidv4().substring(0, 8)}`,
    },
  });
}

describe("membersRouter.create - organization member limit enforcement", () => {
  describe("cloud:hobby plan (2 member limit)", () => {
    const hobbyMemberLimit =
      entitlementAccess["cloud:hobby"].entitlementLimits[
        "organization-member-count"
      ];
    if (typeof hobbyMemberLimit !== "number" || hobbyMemberLimit < 2) {
      throw new Error(
        "expected cloud:hobby organization-member-count to be a number >= 2; the concurrency tests need one free seat above the owner",
      );
    }

    it("should allow adding a member when within limit", async () => {
      const { org, caller } = await prepare("cloud:hobby");

      // Org already has 1 member (owner), so we can add 1 more
      const newUser = await createTestUser();

      // This should succeed (1 existing + 1 new = 2, which is the limit)
      await expect(
        caller.members.create({
          orgId: org.id,
          emails: [newUser.email!],
          orgRole: Role.MEMBER,
        }),
      ).resolves.toEqual({
        invited: [],
        added: [newUser.email],
        addedToProject: [],
        failed: [],
      });

      // Verify the membership was created
      const membership = await prisma.organizationMembership.findFirst({
        where: { orgId: org.id, userId: newUser.id },
      });
      expect(membership).not.toBeNull();
      expect(membership?.role).toBe(Role.MEMBER);
    });

    it("fails the email with seat_limit when exceeding member limit with existing members", async () => {
      const { org, caller } = await prepare("cloud:hobby");

      // Add one more member to reach the limit (owner + 1 = 2)
      const user1 = await createTestUser();
      await createOrgMembership(prisma, {
        userId: user1.id,
        orgId: org.id,
        role: Role.MEMBER,
      });

      // Now try to add a third member - this should fail
      const user2 = await createTestUser();

      await expect(
        caller.members.create({
          orgId: org.id,
          emails: [user2.email!],
          orgRole: Role.MEMBER,
        }),
      ).resolves.toEqual({
        invited: [],
        added: [],
        addedToProject: [],
        failed: [{ email: user2.email, reason: "seat_limit" }],
      });
    });

    it("does not admit more members than the limit under concurrent requests", async () => {
      // Counting outside a transaction lets concurrent requests all observe
      // the same pre-insert count and all pass the check, so the limit only
      // holds if the count-check-create sequence is serialized.
      const { org, caller } = await prepare("cloud:hobby");

      // Org already has 1 member (the owner), so exactly one of the
      // concurrent requests may create a membership.
      const users = await Promise.all(
        Array.from({ length: 5 }, () => createTestUser()),
      );

      const results = await Promise.all(
        users.map((user) =>
          caller.members.create({
            orgId: org.id,
            emails: [user.email!],
            orgRole: Role.MEMBER,
          }),
        ),
      );

      const memberCount = await prisma.organizationMembership.count({
        where: { orgId: org.id },
      });
      expect(memberCount).toBe(hobbyMemberLimit);

      expect(results.flatMap((result) => result.added)).toHaveLength(1);
      // every loser lost to the limit check, not to an incidental error
      expect(
        results.flatMap((result) => result.failed.map(({ reason }) => reason)),
      ).toEqual(Array(users.length - 1).fill("seat_limit"));
    }, 25_000);

    it("does not admit more invitations than the limit under concurrent requests", async () => {
      // Same race on the invitation branch, which creates a different row
      // type behind the same shared seat limit.
      const { org, caller } = await prepare("cloud:hobby");

      const emails = Array.from(
        { length: 5 },
        () => `concurrent-${uuidv4().substring(0, 8)}@test.com`,
      );

      const results = await Promise.all(
        emails.map((email) =>
          caller.members.create({
            orgId: org.id,
            emails: [email],
            orgRole: Role.MEMBER,
          }),
        ),
      );

      const inviteCount = await prisma.membershipInvitation.count({
        where: { orgId: org.id },
      });
      // owner + 1 invitation = the hobby limit
      expect(inviteCount).toBe(hobbyMemberLimit - 1);

      expect(results.flatMap((result) => result.invited)).toHaveLength(1);
      expect(
        results.flatMap((result) => result.failed.map(({ reason }) => reason)),
      ).toEqual(Array(emails.length - 1).fill("seat_limit"));
    }, 25_000);

    it("fails the email with seat_limit when exceeding member limit with pending invitations", async () => {
      const { org, caller, ownerUser } = await prepare("cloud:hobby");

      // Create a pending invitation (owner + 1 invite = 2)
      await prisma.membershipInvitation.create({
        data: {
          orgId: org.id,
          email: `invited-${uuidv4().substring(0, 8)}@test.com`,
          orgRole: Role.MEMBER,
          invitedByUserId: ownerUser.id,
        },
      });

      // Now try to invite another user - this should fail
      const newEmail = `new-${uuidv4().substring(0, 8)}@test.com`;

      await expect(
        caller.members.create({
          orgId: org.id,
          emails: [newEmail],
          orgRole: Role.MEMBER,
        }),
      ).resolves.toEqual({
        invited: [],
        added: [],
        addedToProject: [],
        failed: [{ email: newEmail, reason: "seat_limit" }],
      });
    });
  });

  describe("cloud:core plan (unlimited members)", () => {
    it("should allow adding 4 members without limit", async () => {
      const { org, caller } = await prepare("cloud:core");

      // Create and add 4 members
      for (let i = 0; i < 4; i++) {
        const user = await createTestUser();

        await expect(
          caller.members.create({
            orgId: org.id,
            emails: [user.email!],
            orgRole: Role.MEMBER,
          }),
        ).resolves.not.toThrow();
      }

      // Verify all members were created (owner + 4 = 5)
      const memberCount = await prisma.organizationMembership.count({
        where: { orgId: org.id },
      });
      expect(memberCount).toBe(5);
    }, 25_000);
  });

  describe("invitation creation with limits", () => {
    it("should allow creating invitation when within limit on cloud:hobby", async () => {
      const { org, caller } = await prepare("cloud:hobby");

      // Org has 1 member (owner), so we can create 1 invitation
      const newEmail = `invite-${uuidv4().substring(0, 8)}@test.com`;

      await expect(
        caller.members.create({
          orgId: org.id,
          emails: [newEmail],
          orgRole: Role.MEMBER,
        }),
      ).resolves.not.toThrow();

      // Verify the invitation was created
      const invitation = await prisma.membershipInvitation.findFirst({
        where: { orgId: org.id, email: newEmail },
      });
      expect(invitation).not.toBeNull();
    });

    it("should allow creating invitations without limit on paid plans", async () => {
      const { org, caller } = await prepare("cloud:team");

      // Create 4 invitations
      for (let i = 0; i < 4; i++) {
        const email = `invite-${uuidv4().substring(0, 8)}@test.com`;

        await expect(
          caller.members.create({
            orgId: org.id,
            emails: [email],
            orgRole: Role.MEMBER,
          }),
        ).resolves.not.toThrow();
      }

      // Verify all invitations were created
      const inviteCount = await prisma.membershipInvitation.count({
        where: { orgId: org.id },
      });
      expect(inviteCount).toBe(4);
    }, 25_000);
  });
});

describe("membersRouter.create - invitation email", () => {
  it("flags new invitees on SSO-enforced domains so the link opens sign-in", async () => {
    const { org, caller } = await prepare("cloud:team");
    const ssoEmail = `invite-${uuidv4().substring(0, 8)}@${SSO_ENFORCED_DOMAIN}`;
    const otherEmail = `invite-${uuidv4().substring(0, 8)}@test.com`;

    for (const email of [ssoEmail, otherEmail]) {
      await caller.members.create({
        orgId: org.id,
        emails: [email],
        orgRole: Role.MEMBER,
      });
    }

    expect(sendMembershipInvitationEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: ssoEmail,
        userExists: false,
        ssoEnforced: true,
      }),
    );
    expect(sendMembershipInvitationEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: otherEmail,
        userExists: false,
        ssoEnforced: false,
      }),
    );
  });
});

describe("membersRouter.create - several emails", () => {
  it("returns each email's outcome from one call", async () => {
    const { org, caller, ownerUser } = await prepare("cloud:team");
    const existingUser = await createTestUser();
    const member = await createTestUser();
    await createOrgMembership(prisma, {
      userId: member.id,
      orgId: org.id,
      role: Role.MEMBER,
    });
    const pendingEmail = `pending-${uuidv4().substring(0, 8)}@test.com`;
    await prisma.membershipInvitation.create({
      data: {
        orgId: org.id,
        email: pendingEmail,
        orgRole: Role.MEMBER,
        invitedByUserId: ownerUser.id,
      },
    });
    const newEmail = `new-${uuidv4().substring(0, 8)}@test.com`;

    const result = await caller.members.create({
      orgId: org.id,
      emails: [
        member.email!,
        ` ${newEmail.toUpperCase()} `,
        pendingEmail,
        existingUser.email!,
        newEmail,
      ],
      orgRole: Role.VIEWER,
    });

    expect(result).toEqual({
      invited: [newEmail],
      added: [existingUser.email],
      addedToProject: [],
      failed: [
        { email: member.email, reason: "already_member" },
        { email: pendingEmail, reason: "pending_invite" },
      ],
    });
    expect(
      await prisma.membershipInvitation.findMany({
        where: { orgId: org.id, email: { in: [newEmail, pendingEmail] } },
        select: { email: true, orgRole: true },
        orderBy: { email: "asc" },
      }),
    ).toEqual([
      { email: newEmail, orgRole: Role.VIEWER },
      { email: pendingEmail, orgRole: Role.MEMBER },
    ]);
  });

  it("counts an address as invited when a step after the write fails", async () => {
    const { org, caller } = await prepare("cloud:team");
    const existingUser = await createTestUser();
    const newEmail = `new-${uuidv4().substring(0, 8)}@test.com`;
    sendMembershipInvitationEmail
      .mockRejectedValueOnce(new Error("mail down"))
      .mockRejectedValueOnce(new Error("mail down"));

    const result = await caller.members.create({
      orgId: org.id,
      emails: [newEmail, existingUser.email!],
      orgRole: Role.MEMBER,
    });

    expect(result).toEqual({
      invited: [newEmail],
      added: [existingUser.email],
      addedToProject: [],
      failed: [],
    });
    expect(
      await prisma.membershipInvitation.count({
        where: { orgId: org.id, email: newEmail },
      }),
    ).toBe(1);
    expect(
      await prisma.organizationMembership.count({
        where: { orgId: org.id, userId: existingUser.id },
      }),
    ).toBe(1);
  });

  it("sends the invitation emails once every address is written", async () => {
    const { org, caller } = await prepare("cloud:team");
    const emails = [1, 2].map(
      (n) => `new-${n}-${uuidv4().substring(0, 8)}@test.com`,
    );
    const writtenAtFirstSend: number[] = [];
    sendMembershipInvitationEmail.mockImplementationOnce(async () => {
      writtenAtFirstSend.push(
        await prisma.membershipInvitation.count({
          where: { orgId: org.id, email: { in: emails } },
        }),
      );
    });

    await caller.members.create({
      orgId: org.id,
      emails,
      orgRole: Role.MEMBER,
    });

    expect(writtenAtFirstSend).toEqual([2]);
    for (const email of emails) {
      expect(sendMembershipInvitationEmail).toHaveBeenCalledWith(
        expect.objectContaining({ to: email }),
      );
    }
  });

  it("still sends the invitation email when the audit log fails", async () => {
    const { org, caller } = await prepare("cloud:team");
    const newEmail = `new-${uuidv4().substring(0, 8)}@test.com`;
    failNextAuditLog.current = true;

    const result = await caller.members.create({
      orgId: org.id,
      emails: [newEmail],
      orgRole: Role.MEMBER,
    });

    expect(result.invited).toEqual([newEmail]);
    expect(sendMembershipInvitationEmail).toHaveBeenCalledWith(
      expect.objectContaining({ to: newEmail }),
    );
  });

  it("invites up to the seat limit and fails the rest with seat_limit", async () => {
    const { org, caller } = await prepare("cloud:hobby");
    // The owner holds one of the two Hobby seats.
    const emails = Array.from(
      { length: 3 },
      (_, index) => `seat-${index}-${uuidv4().substring(0, 8)}@test.com`,
    );

    const result = await caller.members.create({
      orgId: org.id,
      emails,
      orgRole: Role.MEMBER,
    });

    expect(result).toEqual({
      invited: [emails[0]],
      added: [],
      addedToProject: [],
      failed: [
        { email: emails[1], reason: "seat_limit" },
        { email: emails[2], reason: "seat_limit" },
      ],
    });
    expect(
      await prisma.membershipInvitation.count({ where: { orgId: org.id } }),
    ).toBe(1);
  });

  it("replaces a stale pending invitation for an existing user without double-counting the seat", async () => {
    const { org, caller } = await prepare("cloud:hobby");
    // The owner holds one of the two Hobby seats; the stale invitation holds the second.
    const existingUser = await createTestUser();
    const email = existingUser.email!.toLowerCase();
    await prisma.membershipInvitation.create({
      data: {
        orgId: org.id,
        email,
        orgRole: Role.MEMBER,
      },
    });

    const result = await caller.members.create({
      orgId: org.id,
      emails: [email],
      orgRole: Role.MEMBER,
    });

    expect(result).toEqual({
      invited: [],
      added: [email],
      addedToProject: [],
      failed: [],
    });
    expect(
      await prisma.membershipInvitation.count({
        where: { orgId: org.id, email },
      }),
    ).toBe(0);
  });

  it("rejects more addresses than the cap, or a malformed one, as BAD_REQUEST and writes nothing", async () => {
    const { org, caller } = await prepare("cloud:team");

    await expect(
      caller.members.create({
        orgId: org.id,
        emails: Array.from(
          { length: MAX_MEMBER_INVITES_PER_REQUEST + 1 },
          (_, index) => `cap-${index}-${uuidv4().substring(0, 8)}@test.com`,
        ),
        orgRole: Role.MEMBER,
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      caller.members.create({
        orgId: org.id,
        emails: [
          `valid-${uuidv4().substring(0, 8)}@test.com`,
          "not-an-address",
        ],
        orgRole: Role.MEMBER,
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(
      await prisma.membershipInvitation.count({ where: { orgId: org.id } }),
    ).toBe(0);
  });

  it("rejects a caller without member access as FORBIDDEN and writes nothing", async () => {
    const { org, project, ownerUser } = await createTestOrg("cloud:team");
    const session = memberSession(ownerUser, org, project, "cloud:team", {
      orgRole: Role.VIEWER,
      projectRole: Role.VIEWER,
    });
    const viewerCaller = appRouter.createCaller({
      ...createInnerTRPCContext({ session, headers: {} }),
      prisma,
    });

    await expect(
      viewerCaller.members.create({
        orgId: org.id,
        emails: Array.from(
          { length: 3 },
          () => `denied-${uuidv4().substring(0, 8)}@test.com`,
        ),
        orgRole: Role.MEMBER,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(
      await prisma.membershipInvitation.count({ where: { orgId: org.id } }),
    ).toBe(0);
  });
});

describe("membersRouter.create - server events", () => {
  const originalCloudRegion = env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION;

  beforeEach(() => {
    captureMock.mockReset();
    (
      env as { NEXT_PUBLIC_LANGFUSE_CLOUD_REGION?: string }
    ).NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = "EU";
  });

  afterEach(() => {
    (
      env as { NEXT_PUBLIC_LANGFUSE_CLOUD_REGION?: string }
    ).NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = originalCloudRegion;
  });

  function capturedEvents(event: string) {
    return captureMock.mock.calls
      .map(([captured]) => captured)
      .filter((captured) => captured.event === event);
  }

  it("records each invitation and membership it creates, and nothing for a failed email", async () => {
    const { org, project, caller, ownerUser } = await prepare("cloud:team");
    const existingUser = await createTestUser();
    const member = await createTestUser();
    await createOrgMembership(prisma, {
      userId: member.id,
      orgId: org.id,
      role: Role.MEMBER,
    });

    await caller.members.create({
      orgId: org.id,
      emails: [
        `new-${uuidv4().substring(0, 8)}@test.com`,
        existingUser.email!,
        member.email!,
      ],
      orgRole: Role.MEMBER,
      projectId: project.id,
      projectRole: Role.VIEWER,
    });

    const properties = {
      orgRole: Role.MEMBER,
      hasProjectRole: true,
      source: "members",
    };
    expect(capturedEvents("members:invite_created")).toEqual([
      {
        distinctId: ownerUser.id,
        event: "members:invite_created",
        properties: { kind: "invitation", ...properties },
      },
      {
        distinctId: ownerUser.id,
        event: "members:invite_created",
        properties: { kind: "direct_membership", ...properties },
      },
    ]);
  });

  it("records an AI Gateway invitation with its source", async () => {
    const { org, caller, ownerUser } = await prepare("cloud:team");
    const originalAllowlist = [
      ...env.LANGFUSE_AI_GATEWAY_ORGANIZATION_ID_ALLOWLIST,
    ];
    env.LANGFUSE_AI_GATEWAY_ORGANIZATION_ID_ALLOWLIST.push(org.id);

    try {
      await caller.aiGateway.inviteTeam({
        orgId: org.id,
        emails: [`gateway-${uuidv4().substring(0, 8)}@test.com`],
        notifyMembers: false,
      });
    } finally {
      env.LANGFUSE_AI_GATEWAY_ORGANIZATION_ID_ALLOWLIST.splice(
        0,
        env.LANGFUSE_AI_GATEWAY_ORGANIZATION_ID_ALLOWLIST.length,
        ...originalAllowlist,
      );
    }

    expect(capturedEvents("members:invite_created")).toEqual([
      {
        distinctId: ownerUser.id,
        event: "members:invite_created",
        properties: {
          kind: "invitation",
          orgRole: Role.AI_GATEWAY,
          hasProjectRole: false,
          source: "ai_gateway",
        },
      },
    ]);
  });

  it("records each invitation a new user accepts", async () => {
    const email = `accept-${uuidv4().substring(0, 8)}@test.com`;
    const first = await prepare("cloud:team");
    await first.caller.members.create({
      orgId: first.org.id,
      emails: [email],
      orgRole: Role.MEMBER,
    });
    const second = await prepare("cloud:team");
    await second.caller.members.create({
      orgId: second.org.id,
      emails: [email],
      orgRole: Role.NONE,
      projectId: second.project.id,
      projectRole: Role.VIEWER,
    });
    const user = await prisma.user.create({
      data: { id: uuidv4(), email, name: "Invited User" },
    });

    await createProjectMembershipsOnSignup(user);

    const accepted = capturedEvents("members:invite_accepted");
    expect(accepted).toHaveLength(2);
    expect(accepted).toEqual(
      expect.arrayContaining([
        {
          distinctId: user.id,
          event: "members:invite_accepted",
          properties: {
            orgRole: Role.MEMBER,
            hasProjectRole: false,
            daysSinceInvite: 0,
          },
        },
        {
          distinctId: user.id,
          event: "members:invite_accepted",
          properties: {
            orgRole: Role.NONE,
            hasProjectRole: true,
            daysSinceInvite: 0,
          },
        },
      ]),
    );
  });

  it("records a pending invitation an admin revokes", async () => {
    const { org, caller, ownerUser } = await prepare("cloud:team");
    const email = `revoke-${uuidv4().substring(0, 8)}@test.com`;
    await caller.members.create({
      orgId: org.id,
      emails: [email],
      orgRole: Role.VIEWER,
    });
    const invitation = await prisma.membershipInvitation.findFirstOrThrow({
      where: { orgId: org.id, email },
    });

    await caller.members.deleteInvite({
      orgId: org.id,
      inviteId: invitation.id,
    });

    expect(capturedEvents("members:invite_revoked")).toEqual([
      {
        distinctId: ownerUser.id,
        event: "members:invite_revoked",
        properties: {
          orgRole: Role.VIEWER,
          hasProjectRole: false,
          daysSinceInvite: 0,
        },
      },
    ]);
  });
});

describe("membersRouter.allInvitesFromProject", () => {
  it("returns a totalCount that matches project-scoped invitation filtering", async () => {
    const { org, project, ownerUser } = await prepare("cloud:core");
    const otherProject = await prisma.project.create({
      data: {
        id: uuidv4(),
        name: `Other Project ${uuidv4().substring(0, 8)}`,
        orgId: org.id,
      },
    });
    const projectOnlyUser = await createTestUser();
    const orgMembership = await createOrgMembership(prisma, {
      userId: projectOnlyUser.id,
      orgId: org.id,
      role: Role.NONE,
    });
    await createProjectMembership(prisma, {
      orgId: org.id,
      userId: projectOnlyUser.id,
      projectId: project.id,
      role: Role.MEMBER,
      orgMembershipId: orgMembership.id,
    });

    const orgInviteEmail = `org-invite-${uuidv4().substring(0, 8)}@test.com`;
    const projectInviteEmail = `project-invite-${uuidv4().substring(0, 8)}@test.com`;
    const otherProjectInviteEmail = `other-project-invite-${uuidv4().substring(0, 8)}@test.com`;

    await prisma.membershipInvitation.createMany({
      data: [
        {
          orgId: org.id,
          email: orgInviteEmail,
          orgRole: Role.MEMBER,
          invitedByUserId: ownerUser.id,
        },
        {
          orgId: org.id,
          projectId: project.id,
          email: projectInviteEmail,
          orgRole: Role.NONE,
          projectRole: Role.MEMBER,
          invitedByUserId: ownerUser.id,
        },
        {
          orgId: org.id,
          projectId: otherProject.id,
          email: otherProjectInviteEmail,
          orgRole: Role.NONE,
          projectRole: Role.MEMBER,
          invitedByUserId: ownerUser.id,
        },
      ],
    });

    const projectOnlySession = memberSession(
      projectOnlyUser,
      org,
      project,
      "cloud:core",
      { orgRole: Role.NONE, projectRole: Role.MEMBER },
    );
    const ctx = createInnerTRPCContext({
      session: projectOnlySession,
      headers: {},
    });
    const caller = appRouter.createCaller({ ...ctx, prisma });

    const result = await caller.members.allInvitesFromProject({
      projectId: project.id,
      page: 0,
      limit: 10,
    });

    expect(result.totalCount).toBe(2);
    expect(result.invitations.map((invite) => invite.email).sort()).toEqual(
      [orgInviteEmail, projectInviteEmail].sort(),
    );
  });
});

describe("membersRouter.allFromProject / allFromOrg - role filter", () => {
  async function addMember(params: {
    orgId: string;
    orgRole: Role;
    projectRole?: { projectId: string; role: Role };
  }) {
    const user = await createTestUser();
    const orgMembership = await createOrgMembership(prisma, {
      userId: user.id,
      orgId: params.orgId,
      role: params.orgRole,
    });
    if (params.projectRole) {
      await createProjectMembership(prisma, {
        orgId: params.orgId,
        userId: user.id,
        projectId: params.projectRole.projectId,
        role: params.projectRole.role,
        orgMembershipId: orgMembership.id,
      });
    }
    return user;
  }

  async function prepareMembers() {
    const prepared = await prepare("cloud:core");
    const { org, project } = prepared;
    const otherProject = await prisma.project.create({
      data: {
        id: uuidv4(),
        name: `Other Project ${uuidv4().substring(0, 8)}`,
        orgId: org.id,
      },
    });

    const orgAdmin = await addMember({ orgId: org.id, orgRole: Role.ADMIN });
    const orgAdminViewerInProject = await addMember({
      orgId: org.id,
      orgRole: Role.ADMIN,
      projectRole: { projectId: project.id, role: Role.VIEWER },
    });
    const memberPromotedInProject = await addMember({
      orgId: org.id,
      orgRole: Role.MEMBER,
      projectRole: { projectId: project.id, role: Role.ADMIN },
    });
    const memberPromotedInOtherProject = await addMember({
      orgId: org.id,
      orgRole: Role.MEMBER,
      projectRole: { projectId: otherProject.id, role: Role.ADMIN },
    });

    return {
      ...prepared,
      orgAdmin,
      orgAdminViewerInProject,
      memberPromotedInProject,
      memberPromotedInOtherProject,
    };
  }

  it("filters project members by their effective project role", async () => {
    const {
      caller,
      project,
      orgAdmin,
      orgAdminViewerInProject,
      memberPromotedInProject,
    } = await prepareMembers();

    const admins = await caller.members.allFromProject({
      projectId: project.id,
      roles: [Role.ADMIN],
      page: 0,
      limit: 10,
    });
    expect(admins.totalCount).toBe(2);
    expect(admins.memberships.map((m) => m.userId).sort()).toEqual(
      [orgAdmin.id, memberPromotedInProject.id].sort(),
    );

    const viewers = await caller.members.allFromProject({
      projectId: project.id,
      roles: [Role.VIEWER],
      page: 0,
      limit: 10,
    });
    expect(viewers.memberships.map((m) => m.userId)).toEqual([
      orgAdminViewerInProject.id,
    ]);
  });

  it("matches any of several roles and combines with search", async () => {
    const { caller, project, ownerUser, orgAdmin, memberPromotedInProject } =
      await prepareMembers();

    const ownersAndAdmins = await caller.members.allFromProject({
      projectId: project.id,
      roles: [Role.OWNER, Role.ADMIN],
      page: 0,
      limit: 10,
    });
    expect(ownersAndAdmins.totalCount).toBe(3);
    expect(ownersAndAdmins.memberships.map((m) => m.userId).sort()).toEqual(
      [ownerUser.id, orgAdmin.id, memberPromotedInProject.id].sort(),
    );

    const searched = await caller.members.allFromProject({
      projectId: project.id,
      roles: [Role.ADMIN],
      searchQuery: memberPromotedInProject.email ?? undefined,
      page: 0,
      limit: 10,
    });
    expect(searched.totalCount).toBe(1);
    expect(searched.memberships.map((m) => m.userId)).toEqual([
      memberPromotedInProject.id,
    ]);
  });

  it("filters organization members by their organization role", async () => {
    const { caller, org, orgAdmin, orgAdminViewerInProject } =
      await prepareMembers();

    const admins = await caller.members.allFromOrg({
      orgId: org.id,
      roles: [Role.ADMIN],
      page: 0,
      limit: 10,
    });
    expect(admins.totalCount).toBe(2);
    expect(admins.memberships.map((m) => m.userId).sort()).toEqual(
      [orgAdmin.id, orgAdminViewerInProject.id].sort(),
    );
  });
});

describe("membersRouter.updateOrgMembership - audit log state capture", () => {
  it("records both before and after when changing an org role", async () => {
    const { org, caller } = await prepare("cloud:core");

    const targetUser = await createTestUser();
    const membership = await createOrgMembership(prisma, {
      userId: targetUser.id,
      orgId: org.id,
      role: Role.MEMBER,
    });

    await caller.members.updateOrgMembership({
      orgId: org.id,
      orgMembershipId: membership.id,
      role: Role.VIEWER,
    });

    const logEntry = await prisma.auditLog.findFirst({
      where: {
        orgId: org.id,
        resourceType: "orgMembership",
        resourceId: membership.id,
        action: "update",
      },
      orderBy: { createdAt: "desc" },
    });

    expect(logEntry).not.toBeNull();
    expect(logEntry?.before).not.toBeNull();
    expect(logEntry?.after).not.toBeNull();

    const before = JSON.parse(logEntry!.before!);
    const after = JSON.parse(logEntry!.after!);
    expect(before.role).toBe(Role.MEMBER);
    expect(after.role).toBe(Role.VIEWER);
  });
});

describe("membersRouter - ownership changes", () => {
  it("requires ownership rights for OWNER and lets admins set any other role", async () => {
    const { org, project, ownerUser } = await createTestOrg("cloud:team");
    const admin = await createTestUser();
    await createOrgMembership(prisma, {
      userId: admin.id,
      orgId: org.id,
      role: Role.ADMIN,
    });
    const session = memberSession(admin, org, project, "cloud:team", {
      orgRole: Role.ADMIN,
      projectRole: Role.ADMIN,
    });
    const caller = appRouter.createCaller({
      ...createInnerTRPCContext({ session, headers: {} }),
      prisma,
    });
    const member = await createTestUser();
    const memberMembership = await createOrgMembership(prisma, {
      userId: member.id,
      orgId: org.id,
      role: Role.MEMBER,
    });
    const ownerMembership =
      await prisma.organizationMembership.findFirstOrThrow({
        where: { orgId: org.id, userId: ownerUser.id },
      });

    await expect(
      caller.members.updateOrgMembership({
        orgId: org.id,
        orgMembershipId: memberMembership.id,
        role: Role.OWNER,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      caller.members.updateProjectRole({
        orgId: org.id,
        orgMembershipId: ownerMembership.id,
        userId: ownerUser.id,
        projectId: project.id,
        projectRole: Role.VIEWER,
      }),
    ).resolves.toMatchObject({ userId: ownerUser.id, role: Role.VIEWER });
  });

  it("lets an org owner grant project OWNER whatever their own project role", async () => {
    const { org, project, ownerUser } = await createTestOrg("cloud:team");
    const session = memberSession(ownerUser, org, project, "cloud:team", {
      orgRole: Role.OWNER,
      projectRole: Role.VIEWER,
    });
    const caller = appRouter.createCaller({
      ...createInnerTRPCContext({ session, headers: {} }),
      prisma,
    });
    const member = await createTestUser();
    const membership = await createOrgMembership(prisma, {
      userId: member.id,
      orgId: org.id,
      role: Role.MEMBER,
    });

    await expect(
      caller.members.updateProjectRole({
        orgId: org.id,
        orgMembershipId: membership.id,
        userId: member.id,
        projectId: project.id,
        projectRole: Role.OWNER,
      }),
    ).resolves.toMatchObject({ userId: member.id, role: Role.OWNER });
  });
});

describe("membersRouter.updateProjectRole - rbac-project-roles entitlement", () => {
  it.each([
    "cloud:hobby",
    "cloud:core",
    "cloud:pro",
    "oss",
    "self-hosted:pro",
  ] as const)(
    "rejects assigning a project role on %s (no rbac-project-roles)",
    async (plan) => {
      const { org, project, caller } = await prepare(plan);

      const targetUser = await createTestUser();
      const orgMembership = await createOrgMembership(prisma, {
        userId: targetUser.id,
        orgId: org.id,
        role: Role.MEMBER,
      });

      await expect(
        caller.members.updateProjectRole({
          orgId: org.id,
          orgMembershipId: orgMembership.id,
          userId: targetUser.id,
          projectId: project.id,
          projectRole: Role.VIEWER,
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      const row = await prisma.projectMembership.findUnique({
        where: {
          projectId_userId: {
            projectId: project.id,
            userId: targetUser.id,
          },
        },
      });
      expect(row).toBeNull();
    },
  );

  it.each([
    "cloud:team",
    "cloud:enterprise",
    "self-hosted:enterprise",
  ] as const)("allows assigning a project role on %s", async (plan) => {
    const { org, project, caller } = await prepare(plan);

    const targetUser = await createTestUser();
    const orgMembership = await createOrgMembership(prisma, {
      userId: targetUser.id,
      orgId: org.id,
      role: Role.MEMBER,
    });

    await expect(
      caller.members.updateProjectRole({
        orgId: org.id,
        orgMembershipId: orgMembership.id,
        userId: targetUser.id,
        projectId: project.id,
        projectRole: Role.VIEWER,
      }),
    ).resolves.toMatchObject({ userId: targetUser.id, role: Role.VIEWER });
  });

  it("allows clearing an existing project role on cloud:hobby without entitlement", async () => {
    const { org, project, caller } = await prepare("cloud:hobby");

    const targetUser = await createTestUser();
    const orgMembership = await createOrgMembership(prisma, {
      userId: targetUser.id,
      orgId: org.id,
      role: Role.MEMBER,
    });
    await createProjectMembership(prisma, {
      orgId: org.id,
      userId: targetUser.id,
      projectId: project.id,
      role: Role.VIEWER,
      orgMembershipId: orgMembership.id,
    });

    await expect(
      caller.members.updateProjectRole({
        orgId: org.id,
        orgMembershipId: orgMembership.id,
        userId: targetUser.id,
        projectId: project.id,
        projectRole: Role.NONE,
      }),
    ).resolves.toMatchObject({ userId: targetUser.id });

    const row = await prisma.projectMembership.findUnique({
      where: {
        projectId_userId: {
          projectId: project.id,
          userId: targetUser.id,
        },
      },
    });
    expect(row).toBeNull();
  });
});

describe("membersRouter.updateProjectRole - audit log state capture", () => {
  it("records action=create with after when assigning a new project role", async () => {
    const { org, project, caller } = await prepare("cloud:team");

    const targetUser = await createTestUser();
    const orgMembership = await createOrgMembership(prisma, {
      userId: targetUser.id,
      orgId: org.id,
      role: Role.MEMBER,
    });

    await caller.members.updateProjectRole({
      orgId: org.id,
      orgMembershipId: orgMembership.id,
      userId: targetUser.id,
      projectId: project.id,
      projectRole: Role.ADMIN,
    });

    const logEntry = await prisma.auditLog.findFirst({
      where: {
        orgId: org.id,
        resourceType: "projectMembership",
        resourceId: `${project.id}--${targetUser.id}`,
      },
      orderBy: { createdAt: "desc" },
    });

    expect(logEntry).not.toBeNull();
    expect(logEntry?.action).toBe("create");
    expect(logEntry?.before).toBeNull();
    expect(logEntry?.after).not.toBeNull();

    const after = JSON.parse(logEntry!.after!);
    expect(after.role).toBe(Role.ADMIN);
    expect(after.projectId).toBe(project.id);
    expect(after.userId).toBe(targetUser.id);
  });

  it("records action=update with before and after when changing an existing project role", async () => {
    const { org, project, caller } = await prepare("cloud:team");

    const targetUser = await createTestUser();
    const orgMembership = await createOrgMembership(prisma, {
      userId: targetUser.id,
      orgId: org.id,
      role: Role.MEMBER,
    });
    await createProjectMembership(prisma, {
      orgId: org.id,
      userId: targetUser.id,
      projectId: project.id,
      role: Role.VIEWER,
      orgMembershipId: orgMembership.id,
    });

    await caller.members.updateProjectRole({
      orgId: org.id,
      orgMembershipId: orgMembership.id,
      userId: targetUser.id,
      projectId: project.id,
      projectRole: Role.ADMIN,
    });

    const logEntry = await prisma.auditLog.findFirst({
      where: {
        orgId: org.id,
        resourceType: "projectMembership",
        resourceId: `${project.id}--${targetUser.id}`,
        action: "update",
      },
      orderBy: { createdAt: "desc" },
    });

    expect(logEntry).not.toBeNull();
    expect(logEntry?.before).not.toBeNull();
    expect(logEntry?.after).not.toBeNull();

    const before = JSON.parse(logEntry!.before!);
    const after = JSON.parse(logEntry!.after!);
    expect(before.role).toBe(Role.VIEWER);
    expect(after.role).toBe(Role.ADMIN);
  });

  it("uses consistent resourceId across create, update, and delete", async () => {
    const { org, project, caller } = await prepare("cloud:team");

    const targetUser = await createTestUser();
    const orgMembership = await createOrgMembership(prisma, {
      userId: targetUser.id,
      orgId: org.id,
      role: Role.MEMBER,
    });

    // create
    await caller.members.updateProjectRole({
      orgId: org.id,
      orgMembershipId: orgMembership.id,
      userId: targetUser.id,
      projectId: project.id,
      projectRole: Role.VIEWER,
    });

    // update
    await caller.members.updateProjectRole({
      orgId: org.id,
      orgMembershipId: orgMembership.id,
      userId: targetUser.id,
      projectId: project.id,
      projectRole: Role.ADMIN,
    });

    // delete
    await caller.members.updateProjectRole({
      orgId: org.id,
      orgMembershipId: orgMembership.id,
      userId: targetUser.id,
      projectId: project.id,
      projectRole: null,
    });

    const expectedResourceId = `${project.id}--${targetUser.id}`;
    const logs = await prisma.auditLog.findMany({
      where: {
        orgId: org.id,
        resourceType: "projectMembership",
        resourceId: expectedResourceId,
      },
      orderBy: { createdAt: "asc" },
    });

    expect(logs.map((l) => l.action)).toEqual(["create", "update", "delete"]);
  });
});

describe("membersRouter.updateProjectRole - orgMembership/userId consistency", () => {
  it("rejects a mismatched orgMembershipId / userId pair with BAD_REQUEST and writes nothing", async () => {
    const { org, project, caller } = await prepare("cloud:team");

    // The org member who actually owns the targeted org membership.
    const targetUser = await createTestUser();
    const orgMembership = await createOrgMembership(prisma, {
      userId: targetUser.id,
      orgId: org.id,
      role: Role.MEMBER,
    });

    // A different, unrelated user whose id the caller tries to smuggle in.
    // Project access is resolved via orgMembershipId, so accepting this would
    // grant the role to targetUser while recording it against otherUser in both
    // the ProjectMembership row and the audit log.
    const otherUser = await createTestUser();

    await expect(
      caller.members.updateProjectRole({
        orgId: org.id,
        orgMembershipId: orgMembership.id,
        userId: otherUser.id,
        projectId: project.id,
        projectRole: Role.ADMIN,
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    // No ProjectMembership row and no audit log entry should have been written.
    const rows = await prisma.projectMembership.findMany({
      where: { projectId: project.id },
    });
    expect(rows).toHaveLength(0);

    const logs = await prisma.auditLog.findMany({
      where: {
        orgId: org.id,
        resourceType: "projectMembership",
        resourceId: `${project.id}--${otherUser.id}`,
      },
    });
    expect(logs).toHaveLength(0);
  });

  it("allows a matching orgMembershipId / userId pair", async () => {
    const { org, project, caller } = await prepare("cloud:team");

    const targetUser = await createTestUser();
    const orgMembership = await createOrgMembership(prisma, {
      userId: targetUser.id,
      orgId: org.id,
      role: Role.MEMBER,
    });

    await expect(
      caller.members.updateProjectRole({
        orgId: org.id,
        orgMembershipId: orgMembership.id,
        userId: targetUser.id,
        projectId: project.id,
        projectRole: Role.ADMIN,
      }),
    ).resolves.toMatchObject({ userId: targetUser.id, role: Role.ADMIN });

    const row = await prisma.projectMembership.findUnique({
      where: {
        projectId_userId: { projectId: project.id, userId: targetUser.id },
      },
    });
    expect(row?.role).toBe(Role.ADMIN);
    expect(row?.orgMembershipId).toBe(orgMembership.id);
  });
});

describe("membersRouter.create - duplicate project membership", () => {
  it("fails as already_member when re-adding an existing org member to a project they already belong to", async () => {
    const { org, project, caller } = await prepare("cloud:team");
    const user = await createTestUser();
    const orgMembership = await createOrgMembership(prisma, {
      userId: user.id,
      orgId: org.id,
      role: Role.MEMBER,
    });
    await createProjectMembership(prisma, {
      orgId: org.id,
      userId: user.id,
      projectId: project.id,
      role: Role.VIEWER,
      orgMembershipId: orgMembership.id,
    });

    await expect(
      caller.members.create({
        orgId: org.id,
        emails: [user.email!],
        orgRole: Role.NONE,
        projectId: project.id,
        projectRole: Role.VIEWER,
      }),
    ).resolves.toEqual({
      invited: [],
      added: [],
      addedToProject: [],
      failed: [{ email: user.email, reason: "already_member" }],
    });
  });
});

describe("membersRouter.create - project role for an existing member", () => {
  it("adds the project role and reports it apart, without an email", async () => {
    const { org, project, caller } = await prepare("cloud:team");
    const user = await createTestUser();
    await createOrgMembership(prisma, {
      userId: user.id,
      orgId: org.id,
      role: Role.MEMBER,
    });
    sendMembershipInvitationEmail.mockClear();

    await expect(
      caller.members.create({
        orgId: org.id,
        emails: [user.email!],
        orgRole: Role.NONE,
        projectId: project.id,
        projectRole: Role.VIEWER,
      }),
    ).resolves.toEqual({
      invited: [],
      added: [],
      addedToProject: [user.email],
      failed: [],
    });
    expect(sendMembershipInvitationEmail).not.toHaveBeenCalled();
    const row = await prisma.projectMembership.findUnique({
      where: { projectId_userId: { projectId: project.id, userId: user.id } },
    });
    expect(row?.role).toBe(Role.VIEWER);
  });
});

describe("membersRouter.create - duplicate org membership", () => {
  it("fails as already_member when a concurrent request already created the org membership", async () => {
    const { org, caller } = await prepare("cloud:team");
    const user = await createTestUser();

    // Simulate the concurrent race the create path guards against: the
    // existing-membership pre-check sees no row, but by the time the org
    // membership is created another request has already inserted the
    // (orgId, userId) row, so the unique constraint fires. Seed the real row
    // and stub only the pre-check so the request reaches the create.
    await createOrgMembership(prisma, {
      userId: user.id,
      orgId: org.id,
      role: Role.MEMBER,
    });
    const findFirstSpy = vi
      .spyOn(prisma.organizationMembership, "findFirst")
      .mockResolvedValueOnce(null);

    try {
      await expect(
        caller.members.create({
          orgId: org.id,
          emails: [user.email!],
          orgRole: Role.MEMBER,
        }),
      ).resolves.toEqual({
        invited: [],
        added: [],
        addedToProject: [],
        failed: [{ email: user.email, reason: "already_member" }],
      });
    } finally {
      findFirstSpy.mockRestore();
    }
  });
});

describe("membersRouter.updateProjectRole - project organization consistency", () => {
  it("rejects a project from another organization without writing membership or audit log", async () => {
    const { org, ownerUser, caller } = await prepare("cloud:team");
    const { project: otherOrgProject } = await createTestOrg("cloud:team");

    const orgMembership = await prisma.organizationMembership.findUniqueOrThrow(
      {
        where: {
          orgId_userId: {
            orgId: org.id,
            userId: ownerUser.id,
          },
        },
      },
    );

    await expect(
      caller.members.updateProjectRole({
        orgId: org.id,
        orgMembershipId: orgMembership.id,
        userId: ownerUser.id,
        projectId: otherOrgProject.id,
        projectRole: Role.OWNER,
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    const projectMembership = await prisma.projectMembership.findUnique({
      where: {
        projectId_userId: {
          projectId: otherOrgProject.id,
          userId: ownerUser.id,
        },
      },
    });
    expect(projectMembership).toBeNull();

    const auditLogs = await prisma.auditLog.findMany({
      where: {
        orgId: org.id,
        resourceType: "projectMembership",
        resourceId: `${otherOrgProject.id}--${ownerUser.id}`,
      },
    });
    expect(auditLogs).toHaveLength(0);
  });
});

describe("membersRouter.create - project organization consistency", () => {
  it("rejects a project-only invite whose project belongs to another organization", async () => {
    // The caller is a VIEWER in the target org but OWNER of their own org.
    // Their project-level rights there must not stand in for
    // organizationMembers:CUD on the target org.
    const { org: targetOrg, project: targetProject } =
      await createTestOrg("cloud:team");
    const {
      org: callerOrg,
      project: callerProject,
      ownerUser: caller,
    } = await createTestOrg("cloud:team");
    await createOrgMembership(prisma, {
      userId: caller.id,
      orgId: targetOrg.id,
      role: Role.VIEWER,
    });

    const session = memberSession(
      caller,
      targetOrg,
      targetProject,
      "cloud:team",
      {
        orgRole: Role.VIEWER,
        projectRole: Role.VIEWER,
      },
    );
    const callerSession = memberSession(
      caller,
      callerOrg,
      callerProject,
      "cloud:team",
    );
    session.user.organizations.push(...callerSession.user.organizations);
    session.policies[0].push(...callerSession.policies[0]);
    const ctx = createInnerTRPCContext({ session, headers: {} });
    const trpc = appRouter.createCaller({ ...ctx, prisma });

    const existingUser = await createTestUser();
    const unknownEmail = `unknown-${uuidv4().substring(0, 8)}@test.com`;

    for (const email of [existingUser.email!, unknownEmail]) {
      await expect(
        trpc.members.create({
          orgId: targetOrg.id,
          emails: [email],
          orgRole: Role.NONE,
          projectId: callerProject.id,
        }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });
    }

    expect(
      await prisma.organizationMembership.count({
        where: { orgId: targetOrg.id, userId: existingUser.id },
      }),
    ).toBe(0);
    expect(
      await prisma.membershipInvitation.count({
        where: { orgId: targetOrg.id },
      }),
    ).toBe(0);
  });
});

describe("membersRouter - gateway key revocation", () => {
  async function createBoundGatewayKey(orgId: string, userId: string) {
    return createApiKey(prisma, {
      tenant: OrganizationId(orgId),
      scope: UserId(userId),
      role: SystemRoleId("AI_GATEWAY"),
      createdBy: UserId(userId),
    });
  }

  async function keyExists(id: string) {
    return (await prisma.apiKey.count({ where: { id } })) > 0;
  }

  it("deleteMembership revokes the removed member's bound gateway keys", async () => {
    const { org, caller } = await prepare("cloud:core");
    const member = await createTestUser();
    const membership = await createOrgMembership(prisma, {
      userId: member.id,
      orgId: org.id,
      role: Role.MEMBER,
    });
    const key = await createBoundGatewayKey(org.id, member.id);
    await prisma.gatewayApiKeyAssociation.create({
      data: { apiKeyId: key.id, metadata: { team: "search" } },
    });

    await caller.members.deleteMembership({
      orgId: org.id,
      orgMembershipId: membership.id,
    });

    expect(await keyExists(key.id)).toBe(false);
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { resourceType: "apiKey", resourceId: key.id, action: "delete" },
    });
    expect(JSON.parse(audit.before!).gatewayAssociation.metadata).toEqual({
      team: "search",
    });
  });

  it.each([Role.MEMBER, Role.VIEWER, Role.NONE])(
    "updateOrgMembership from OWNER to %s keeps the bound gateway key",
    async (role) => {
      const { org, caller } = await prepare("cloud:core");
      const otherOwner = await createTestUser();
      const membership = await createOrgMembership(prisma, {
        userId: otherOwner.id,
        orgId: org.id,
        role: Role.OWNER,
      });
      const key = await createBoundGatewayKey(org.id, otherOwner.id);

      await caller.members.updateOrgMembership({
        orgId: org.id,
        orgMembershipId: membership.id,
        role,
      });

      expect(await keyExists(key.id)).toBe(true);
    },
  );
});

describe("membersRouter - AI_GATEWAY role", () => {
  const originalGatewayAllowlist = [
    ...env.LANGFUSE_AI_GATEWAY_ORGANIZATION_ID_ALLOWLIST,
  ];
  const originalGatewayAvailability = {
    NODE_ENV: env.NODE_ENV,
    LANGFUSE_AI_GATEWAY_ENABLED: env.LANGFUSE_AI_GATEWAY_ENABLED,
    NEXT_PUBLIC_PREVIEW_PR_URL: env.NEXT_PUBLIC_PREVIEW_PR_URL,
  };

  // Only the org allowlist enables the gateway in these tests.
  beforeEach(() => {
    Object.assign(env, {
      NODE_ENV: "test",
      LANGFUSE_AI_GATEWAY_ENABLED: "false",
      NEXT_PUBLIC_PREVIEW_PR_URL: undefined,
    });
  });

  afterEach(() => {
    Object.assign(env, originalGatewayAvailability);
    env.LANGFUSE_AI_GATEWAY_ORGANIZATION_ID_ALLOWLIST.splice(
      0,
      env.LANGFUSE_AI_GATEWAY_ORGANIZATION_ID_ALLOWLIST.length,
      ...originalGatewayAllowlist,
    );
  });

  it("adds an organization member with the AI_GATEWAY role", async () => {
    const { org, caller } = await prepare("cloud:core");
    env.LANGFUSE_AI_GATEWAY_ORGANIZATION_ID_ALLOWLIST.push(org.id);
    const newUser = await createTestUser();

    await caller.members.create({
      orgId: org.id,
      emails: [newUser.email!],
      orgRole: Role.AI_GATEWAY,
    });

    const membership = await prisma.organizationMembership.findFirst({
      where: { orgId: org.id, userId: newUser.id },
    });
    expect(membership?.role).toBe(Role.AI_GATEWAY);
  });

  it("rejects adding an AI_GATEWAY member while the AI Gateway is off", async () => {
    const { org, caller } = await prepare("cloud:core");
    const newUser = await createTestUser();

    await expect(
      caller.members.create({
        orgId: org.id,
        emails: [newUser.email!],
        orgRole: Role.AI_GATEWAY,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(
      await prisma.organizationMembership.count({
        where: { orgId: org.id, userId: newUser.id },
      }),
    ).toBe(0);
  });

  it("rejects changing a member to AI_GATEWAY while the AI Gateway is off", async () => {
    const { org, caller } = await prepare("cloud:core");
    const member = await createTestUser();
    const membership = await createOrgMembership(prisma, {
      userId: member.id,
      orgId: org.id,
      role: Role.MEMBER,
    });

    await expect(
      caller.members.updateOrgMembership({
        orgId: org.id,
        orgMembershipId: membership.id,
        role: Role.AI_GATEWAY,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(
      (
        await prisma.organizationMembership.findUnique({
          where: { id: membership.id },
        })
      )?.role,
    ).toBe(Role.MEMBER);
  });

  it("changes a member to AI_GATEWAY while the AI Gateway is on", async () => {
    const { org, caller } = await prepare("cloud:core");
    env.LANGFUSE_AI_GATEWAY_ORGANIZATION_ID_ALLOWLIST.push(org.id);
    const member = await createTestUser();
    const membership = await createOrgMembership(prisma, {
      userId: member.id,
      orgId: org.id,
      role: Role.MEMBER,
    });

    await caller.members.updateOrgMembership({
      orgId: org.id,
      orgMembershipId: membership.id,
      role: Role.AI_GATEWAY,
    });

    expect(
      (
        await prisma.organizationMembership.findUnique({
          where: { id: membership.id },
        })
      )?.role,
    ).toBe(Role.AI_GATEWAY);
  });

  it("rejects AI_GATEWAY as a project role", async () => {
    const { org, project, caller } = await prepare("cloud:core");
    const newUser = await createTestUser();

    await expect(
      caller.members.create({
        orgId: org.id,
        emails: [newUser.email!],
        orgRole: Role.NONE,
        projectId: project.id,
        projectRole: Role.AI_GATEWAY as never,
      }),
    ).rejects.toThrow();
  });

  it("omits AI_GATEWAY members from project-scoped member lists", async () => {
    const { org, project } = await prepare("cloud:core");
    const gatewayUser = await createTestUser();
    await createOrgMembership(prisma, {
      userId: gatewayUser.id,
      orgId: org.id,
      role: Role.AI_GATEWAY,
    });
    const projectOnlyUser = await createTestUser();
    const orgMembership = await createOrgMembership(prisma, {
      userId: projectOnlyUser.id,
      orgId: org.id,
      role: Role.NONE,
    });
    await createProjectMembership(prisma, {
      orgId: org.id,
      userId: projectOnlyUser.id,
      projectId: project.id,
      role: Role.MEMBER,
      orgMembershipId: orgMembership.id,
    });
    const ctx = createInnerTRPCContext({
      session: memberSession(projectOnlyUser, org, project, "cloud:core", {
        orgRole: Role.NONE,
        projectRole: Role.MEMBER,
      }),
      headers: {},
    });
    const caller = appRouter.createCaller({ ...ctx, prisma });

    const result = await caller.members.allFromProject({
      projectId: project.id,
      page: 0,
      limit: 10,
    });

    expect(result.memberships.map((m) => m.userId)).not.toContain(
      gatewayUser.id,
    );
  });
  it("lists AI_GATEWAY members with a project role in that project", async () => {
    const { org, project, caller } = await prepare("cloud:core");
    const gatewayUser = await createTestUser();
    const gatewayMembership = await createOrgMembership(prisma, {
      userId: gatewayUser.id,
      orgId: org.id,
      role: Role.AI_GATEWAY,
    });
    await createProjectMembership(prisma, {
      orgId: org.id,
      userId: gatewayUser.id,
      projectId: project.id,
      role: Role.VIEWER,
      orgMembershipId: gatewayMembership.id,
    });

    const result = await caller.members.allFromProject({
      projectId: project.id,
      page: 0,
      limit: 10,
    });

    expect(
      result.memberships.find((m) => m.userId === gatewayUser.id)?.projectRole,
    ).toBe(Role.VIEWER);
  });
});
