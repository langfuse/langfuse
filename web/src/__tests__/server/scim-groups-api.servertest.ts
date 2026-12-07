import { makeAPICall } from "@/src/__tests__/test-utils";
import {
  createApiKey,
  createBasicAuthHeader,
} from "@langfuse/shared/src/server";
import { prisma } from "@langfuse/shared/src/db";
import { OrganizationId, SystemRoleId, UserId } from "@langfuse/shared/rbac";
import { randomUUID } from "crypto";
import { createOrgMembership } from "@langfuse/shared/memberships";

type ScimGroup = {
  schemas: string[];
  id: string;
  displayName: string;
  externalId?: string;
  members?: { value: string; display?: string }[];
  meta: { resourceType: string; location: string };
};

type ScimList = {
  totalResults: number;
  startIndex: number;
  itemsPerPage: number;
  Resources: ScimGroup[];
};

const GROUP_SCHEMA = "urn:ietf:params:scim:schemas:core:2.0:Group";
const PATCH_SCHEMA = "urn:ietf:params:scim:api:messages:2.0:PatchOp";

describe("SCIM Groups API", () => {
  const orgId = "seed-org-id";
  const orgApiKey = `pk-lf-org-${randomUUID().substring(0, 8)}`;
  const orgSecretKey = `sk-lf-org-${randomUUID().substring(0, 8)}`;
  const otherOrgId = `scim-groups-other-org-${randomUUID().substring(0, 8)}`;
  const otherOrgApiKey = `pk-lf-org-${randomUUID().substring(0, 8)}`;
  const otherOrgSecretKey = `sk-lf-org-${randomUUID().substring(0, 8)}`;
  const auth = () => createBasicAuthHeader(orgApiKey, orgSecretKey);
  const otherAuth = () =>
    createBasicAuthHeader(otherOrgApiKey, otherOrgSecretKey);

  let alice: string;
  let bob: string;
  let carol: string;
  let outsider: string;

  const uniqueName = (prefix: string) =>
    `${prefix}-${randomUUID().substring(0, 8)}`;

  const createUserInOrg = async (org: string) => {
    const user = await prisma.user.create({
      data: { email: `scim-group-${randomUUID()}@example.com` },
    });
    await createOrgMembership(prisma, {
      orgId: org,
      userId: user.id,
      role: "NONE",
    });
    return user.id;
  };

  const createGroup = async (body: Record<string, unknown>) =>
    makeAPICall<ScimGroup>(
      "POST",
      "/api/public/scim/Groups",
      { schemas: [GROUP_SCHEMA], ...body },
      auth(),
    );

  const patchGroup = async (id: string, Operations: unknown[]) =>
    makeAPICall<ScimGroup>(
      "PATCH",
      `/api/public/scim/Groups/${id}`,
      { schemas: [PATCH_SCHEMA], Operations },
      auth(),
    );

  const memberIds = (group: ScimGroup) =>
    (group.members ?? []).map((m) => m.value).sort();

  beforeAll(async () => {
    const keyCreator = await prisma.user.create({
      data: { email: `apikey-creator-${randomUUID()}@example.com` },
    });
    await prisma.organization.create({
      data: {
        id: otherOrgId,
        name: "SCIM groups other org",
        // Same plan as the seed org, so only org isolation is tested
        cloudConfig: { plan: "Team" },
      },
    });
    await createApiKey(prisma, {
      tenant: OrganizationId(orgId),
      scope: OrganizationId(orgId),
      role: SystemRoleId("LEGACY_ORGANIZATION_API_KEY"),
      createdBy: UserId(keyCreator.id),
      predefinedKeys: { publicKey: orgApiKey, secretKey: orgSecretKey },
    });
    await createApiKey(prisma, {
      tenant: OrganizationId(otherOrgId),
      scope: OrganizationId(otherOrgId),
      role: SystemRoleId("LEGACY_ORGANIZATION_API_KEY"),
      createdBy: UserId(keyCreator.id),
      predefinedKeys: {
        publicKey: otherOrgApiKey,
        secretKey: otherOrgSecretKey,
      },
    });

    alice = await createUserInOrg(orgId);
    bob = await createUserInOrg(orgId);
    carol = await createUserInOrg(orgId);
    outsider = await createUserInOrg(otherOrgId);
  });

  afterAll(async () => {
    await prisma.organization.delete({ where: { id: otherOrgId } });
  });

  describe("discovery", () => {
    it("advertises the Group resource type and schema", async () => {
      const resourceTypes = await makeAPICall<{
        Resources: { id: string; endpoint: string }[];
      }>("GET", "/api/public/scim/ResourceTypes", undefined, auth());
      expect(resourceTypes.status).toBe(200);
      expect(resourceTypes.body.Resources).toContainEqual(
        expect.objectContaining({
          id: "Group",
          endpoint: "/api/public/scim/Groups",
        }),
      );

      const schemas = await makeAPICall<{
        totalResults: number;
        Resources: { id: string }[];
      }>("GET", "/api/public/scim/Schemas", undefined, auth());
      expect(schemas.body.Resources.map((r) => r.id)).toContain(GROUP_SCHEMA);
      expect(schemas.body.totalResults).toBe(schemas.body.Resources.length);
    });
  });

  describe("POST /Groups", () => {
    it.each([
      { members: { value: "x" } },
      { externalId: 5 },
      { displayName: null },
    ])("rejects %j", async (body) => {
      const res = await createGroup({
        displayName: uniqueName("bad"),
        ...body,
      });
      expect(res.status).toBe(400);
    });

    it("treats null members and externalId as unset", async () => {
      const res = await createGroup({
        displayName: uniqueName("nulls"),
        members: null,
        externalId: null,
      });
      expect(res.status).toBe(201);
      expect(memberIds(res.body)).toEqual([]);
      expect(res.body.externalId).toBeUndefined();
    });

    it("creates a group with members (Okta Group Push)", async () => {
      const displayName = uniqueName("okta-push");
      const externalId = uniqueName("00g");
      const res = await createGroup({
        displayName,
        externalId,
        members: [{ value: alice, display: "alice@example.com" }],
      });

      expect(res.status).toBe(201);
      expect(res.body.schemas).toEqual([GROUP_SCHEMA]);
      expect(res.body.displayName).toBe(displayName);
      expect(res.body.externalId).toBe(externalId);
      expect(memberIds(res.body)).toEqual([alice]);
      expect(res.body.meta.resourceType).toBe("Group");
      expect(res.body.meta.location).toBe(
        `/api/public/scim/Groups/${res.body.id}`,
      );
    });

    it("creates an empty group (Entra creates groups without members)", async () => {
      const res = await createGroup({ displayName: uniqueName("entra") });
      expect(res.status).toBe(201);
      expect(res.body.members).toEqual([]);
    });

    it("allows two groups with the same displayName (Entra ID does)", async () => {
      const displayName = uniqueName("dup");
      expect((await createGroup({ displayName })).status).toBe(201);
      expect((await createGroup({ displayName })).status).toBe(201);
    });

    it("returns 409 for a duplicate externalId in the same org", async () => {
      const externalId = uniqueName("ext");
      expect(
        (await createGroup({ displayName: uniqueName("a"), externalId }))
          .status,
      ).toBe(201);
      const res = await createGroup({
        displayName: uniqueName("b"),
        externalId,
      });
      expect(res.status).toBe(409);
      expect(res.body).toMatchObject({ scimType: "uniqueness" });
    });

    it("returns 400 when displayName is missing", async () => {
      const res = await createGroup({});
      expect(res.status).toBe(400);
    });

    it("returns 400 when a member is not part of the organization", async () => {
      const displayName = uniqueName("outsider");
      const res = await createGroup({
        displayName,
        members: [{ value: outsider }],
      });
      expect(res.status).toBe(400);
      const count = await prisma.group.count({
        where: { orgId, displayName },
      });
      expect(count).toBe(0);
    });
  });

  describe("GET /Groups", () => {
    it("filters by displayName and honours excludedAttributes=members", async () => {
      const displayName = uniqueName("filter me");
      await createGroup({ displayName, members: [{ value: alice }] });

      const filter = encodeURIComponent(`displayName eq "${displayName}"`);
      const res = await makeAPICall<ScimList>(
        "GET",
        `/api/public/scim/Groups?filter=${filter}&excludedAttributes=members`,
        undefined,
        auth(),
      );
      expect(res.status).toBe(200);
      expect(res.body.totalResults).toBe(1);
      expect(res.body.Resources[0].displayName).toBe(displayName);
      expect(res.body.Resources[0]).not.toHaveProperty("members");
    });

    it("filters by externalId", async () => {
      const externalId = randomUUID();
      await createGroup({ displayName: uniqueName("ext"), externalId });
      const filter = encodeURIComponent(`externalId eq "${externalId}"`);
      const res = await makeAPICall<ScimList>(
        "GET",
        `/api/public/scim/Groups?filter=${filter}`,
        undefined,
        auth(),
      );
      expect(res.body.totalResults).toBe(1);
      expect(res.body.Resources[0].externalId).toBe(externalId);
    });

    it("matches displayName case-insensitively", async () => {
      const displayName = uniqueName("Mixed Case");
      await createGroup({ displayName });
      const filter = encodeURIComponent(
        `displayName eq "${displayName.toUpperCase()}"`,
      );
      const res = await makeAPICall<ScimList>(
        "GET",
        `/api/public/scim/Groups?filter=${filter}`,
        undefined,
        auth(),
      );
      expect(res.status).toBe(200);
      expect(res.body.totalResults).toBe(1);
      expect(res.body.Resources[0].displayName).toBe(displayName);
    });

    it("matches externalId case-sensitively", async () => {
      const externalId = randomUUID();
      await createGroup({ displayName: uniqueName("ext-case"), externalId });
      const filter = encodeURIComponent(
        `externalId eq "${externalId.toUpperCase()}"`,
      );
      const res = await makeAPICall<ScimList>(
        "GET",
        `/api/public/scim/Groups?filter=${filter}`,
        undefined,
        auth(),
      );
      expect(res.status).toBe(200);
      expect(res.body.totalResults).toBe(0);
    });

    it("returns an empty list when nothing matches", async () => {
      const filter = encodeURIComponent(`displayName eq "${randomUUID()}"`);
      const res = await makeAPICall<ScimList>(
        "GET",
        `/api/public/scim/Groups?filter=${filter}`,
        undefined,
        auth(),
      );
      expect(res.status).toBe(200);
      expect(res.body.totalResults).toBe(0);
      expect(res.body.Resources).toEqual([]);
    });

    it("returns 400 for an unsupported filter", async () => {
      const filter = encodeURIComponent(`displayName co "x"`);
      const res = await makeAPICall(
        "GET",
        `/api/public/scim/Groups?filter=${filter}`,
        undefined,
        auth(),
      );
      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({ scimType: "invalidFilter" });
    });

    it("paginates with startIndex and count", async () => {
      const page1 = await makeAPICall<ScimList>(
        "GET",
        "/api/public/scim/Groups?startIndex=1&count=1",
        undefined,
        auth(),
      );
      const page2 = await makeAPICall<ScimList>(
        "GET",
        "/api/public/scim/Groups?startIndex=2&count=1",
        undefined,
        auth(),
      );
      expect(page1.body.itemsPerPage).toBe(1);
      expect(page1.body.totalResults).toBeGreaterThan(1);
      expect(page2.body.startIndex).toBe(2);
      expect(page1.body.Resources[0].id).not.toBe(page2.body.Resources[0].id);
    });

    it("does not list groups of another organization", async () => {
      const displayName = uniqueName("isolated");
      await createGroup({ displayName });
      const filter = encodeURIComponent(`displayName eq "${displayName}"`);
      const res = await makeAPICall<ScimList>(
        "GET",
        `/api/public/scim/Groups?filter=${filter}`,
        undefined,
        otherAuth(),
      );
      expect(res.body.totalResults).toBe(0);
    });
  });

  describe("GET /Groups/{id}", () => {
    it("returns the group with members", async () => {
      const created = await createGroup({
        displayName: uniqueName("get"),
        members: [{ value: alice }, { value: bob }],
      });
      const res = await makeAPICall<ScimGroup>(
        "GET",
        `/api/public/scim/Groups/${created.body.id}`,
        undefined,
        auth(),
      );
      expect(res.status).toBe(200);
      expect(memberIds(res.body)).toEqual([alice, bob].sort());
    });

    it("returns 404 for a group of another organization", async () => {
      const created = await createGroup({ displayName: uniqueName("cross") });
      const res = await makeAPICall(
        "GET",
        `/api/public/scim/Groups/${created.body.id}`,
        undefined,
        otherAuth(),
      );
      expect(res.status).toBe(404);
    });
  });

  describe("PATCH /Groups/{id}", () => {
    it("adds members with Entra's capitalized op and a single object value", async () => {
      const created = await createGroup({ displayName: uniqueName("patch") });
      const res = await patchGroup(created.body.id, [
        { op: "Add", path: "members", value: { value: alice } },
      ]);
      expect(res.status).toBe(200);
      expect(memberIds(res.body)).toEqual([alice]);
    });

    it("adding an existing member is a no-op", async () => {
      const created = await createGroup({
        displayName: uniqueName("patch"),
        members: [{ value: alice }],
      });
      const res = await patchGroup(created.body.id, [
        { op: "add", path: "members", value: [{ value: alice }] },
      ]);
      expect(res.status).toBe(200);
      expect(memberIds(res.body)).toEqual([alice]);
    });

    it("removes a member via filtered path (Okta)", async () => {
      const created = await createGroup({
        displayName: uniqueName("patch"),
        members: [{ value: alice }, { value: bob }],
      });
      const res = await patchGroup(created.body.id, [
        { op: "remove", path: `members[value eq "${alice}"]` },
      ]);
      expect(res.status).toBe(200);
      expect(memberIds(res.body)).toEqual([bob]);
    });

    it.each([
      ["single quotes", (id: string) => `members[value eq '${id}']`],
      [
        "an or filter",
        (id: string) => `members[value eq "${id}" or value eq "x"]`,
      ],
      ["a display filter", () => `members[display eq "Bob"]`],
      ["a sub-attribute", () => "members.value"],
    ])(
      "rejects %s on a members path and keeps the members",
      async (_name, path) => {
        const created = await createGroup({
          displayName: uniqueName("patch"),
          members: [{ value: alice }, { value: bob }],
        });
        for (const op of ["remove", "add", "replace"]) {
          const res = await patchGroup(created.body.id, [
            { op, path: path(alice), value: [{ value: alice }] },
          ]);
          expect(res.status).toBe(400);
        }
        const bare = await patchGroup(created.body.id, [
          { op: "remove", path: path(alice) },
        ]);
        expect(bare.status).toBe(400);
        const after = await makeAPICall<ScimGroup>(
          "GET",
          `/api/public/scim/Groups/${created.body.id}`,
          undefined,
          auth(),
        );
        expect(memberIds(after.body)).toEqual([alice, bob].sort());
      },
    );

    it.each([
      [{ op: "replace", path: "members", value: null }],
      [{ op: "replace", value: { members: null } }],
      [{ op: "remove", path: "members", value: null }],
    ])("clears the members with %j", async (operation) => {
      const created = await createGroup({
        displayName: uniqueName("patch"),
        members: [{ value: alice }],
      });
      const res = await patchGroup(created.body.id, [operation]);
      expect(res.status).toBe(200);
      expect(memberIds(res.body)).toEqual([]);
    });

    it("clears externalId with a null replace", async () => {
      const created = await createGroup({
        displayName: uniqueName("patch"),
        externalId: randomUUID(),
      });
      const res = await patchGroup(created.body.id, [
        { op: "replace", path: "externalId", value: null },
      ]);
      expect(res.status).toBe(200);
      expect(res.body.externalId).toBeUndefined();
    });

    it("accepts schema-qualified paths", async () => {
      const created = await createGroup({ displayName: uniqueName("patch") });
      const displayName = uniqueName("renamed");
      const res = await patchGroup(created.body.id, [
        {
          op: "replace",
          path: "urn:ietf:params:scim:schemas:core:2.0:Group:displayName",
          value: displayName,
        },
        {
          op: "add",
          path: "urn:ietf:params:scim:schemas:core:2.0:Group:members",
          value: [{ value: alice }],
        },
      ]);
      expect(res.status).toBe(200);
      expect(res.body.displayName).toBe(displayName);
      expect(memberIds(res.body)).toEqual([alice]);
    });

    it.each([
      [{ op: "replace", path: "members" }],
      [{ op: "replace", path: "externalId" }],
      [{ op: "replace", value: { displayName: null } }],
      [{ op: "replace", path: "externalId", value: 5 }],
    ])("rejects %j and keeps the group", async (operation) => {
      const displayName = uniqueName("patch");
      const created = await createGroup({
        displayName,
        members: [{ value: alice }],
      });
      const res = await patchGroup(created.body.id, [operation]);
      expect(res.status).toBe(400);
      const after = await makeAPICall<ScimGroup>(
        "GET",
        `/api/public/scim/Groups/${created.body.id}`,
        undefined,
        auth(),
      );
      expect(after.body.displayName).toBe(displayName);
      expect(memberIds(after.body)).toEqual([alice]);
    });

    it("treats a null path as a pathless op", async () => {
      const created = await createGroup({ displayName: uniqueName("patch") });
      const res = await patchGroup(created.body.id, [
        { op: "replace", path: null, value: { members: [{ value: alice }] } },
      ]);
      expect(res.status).toBe(200);
      expect(memberIds(res.body)).toEqual([alice]);
    });

    it("removes members listed in value (Entra) and leaves the rest", async () => {
      const created = await createGroup({
        displayName: uniqueName("patch"),
        members: [{ value: alice }, { value: bob }, { value: carol }],
      });
      const res = await patchGroup(created.body.id, [
        { op: "Remove", path: "members", value: [{ value: bob }] },
      ]);
      expect(res.status).toBe(200);
      expect(memberIds(res.body)).toEqual([alice, carol].sort());
    });

    it("removes all members when remove has no value", async () => {
      const created = await createGroup({
        displayName: uniqueName("patch"),
        members: [{ value: alice }, { value: bob }],
      });
      const res = await patchGroup(created.body.id, [
        { op: "remove", path: "members" },
      ]);
      expect(memberIds(res.body)).toEqual([]);
    });

    it("applies a pathless replace with displayName and members (Okta)", async () => {
      const created = await createGroup({
        displayName: uniqueName("patch"),
        members: [{ value: alice }],
      });
      const newName = uniqueName("renamed");
      const res = await patchGroup(created.body.id, [
        {
          op: "replace",
          value: {
            id: created.body.id,
            displayName: newName,
            members: [{ value: bob }],
          },
        },
      ]);
      expect(res.status).toBe(200);
      expect(res.body.displayName).toBe(newName);
      expect(memberIds(res.body)).toEqual([bob]);
    });

    it("sets externalId via path (Entra links existing groups this way)", async () => {
      const created = await createGroup({ displayName: uniqueName("patch") });
      const externalId = randomUUID();
      const res = await patchGroup(created.body.id, [
        { op: "Add", path: "externalId", value: externalId },
      ]);
      expect(res.body.externalId).toBe(externalId);
    });

    it("rejects the whole request when a member is not in the org", async () => {
      const created = await createGroup({
        displayName: uniqueName("patch"),
        members: [{ value: alice }],
      });
      const res = await patchGroup(created.body.id, [
        { op: "add", path: "members", value: [{ value: bob }] },
        { op: "add", path: "members", value: [{ value: outsider }] },
      ]);
      expect(res.status).toBe(400);
      // bob's add was rolled back with the failing op
      const group = await prisma.group.findUniqueOrThrow({
        where: { id: created.body.id },
        include: { members: { include: { organizationMembership: true } } },
      });
      expect(group.members.map((m) => m.organizationMembership.userId)).toEqual(
        [alice],
      );
    });

    it("returns 409 when changing externalId to one already in use", async () => {
      const taken = uniqueName("taken");
      await createGroup({ displayName: uniqueName("a"), externalId: taken });
      const created = await createGroup({ displayName: uniqueName("patch") });
      const res = await patchGroup(created.body.id, [
        { op: "replace", path: "externalId", value: taken },
      ]);
      expect(res.status).toBe(409);
    });

    it("returns 400 without the PatchOp schema", async () => {
      const created = await createGroup({ displayName: uniqueName("patch") });
      const res = await makeAPICall(
        "PATCH",
        `/api/public/scim/Groups/${created.body.id}`,
        { Operations: [] },
        auth(),
      );
      expect(res.status).toBe(400);
    });

    it("follows Okta: add members, then remove one by filter", async () => {
      const created = await createGroup({ displayName: uniqueName("okta") });
      expect(created.status).toBe(201);

      const added = await patchGroup(created.body.id, [
        {
          op: "add",
          path: "members",
          value: [
            { value: alice, display: "alice@example.com" },
            { value: bob, display: "bob@example.com" },
          ],
        },
      ]);
      expect(added.status).toBe(200);
      expect(memberIds(added.body)).toEqual([alice, bob].sort());

      const removed = await patchGroup(created.body.id, [
        { op: "remove", path: `members[value eq "${alice}"]` },
      ]);
      expect(removed.status).toBe(200);
      expect(memberIds(removed.body)).toEqual([bob]);
    });

    it("follows Entra: add a member, then remove only that member", async () => {
      const created = await createGroup({
        displayName: uniqueName("entra"),
        members: [{ value: alice }, { value: carol }],
      });
      expect(created.status).toBe(201);

      const added = await patchGroup(created.body.id, [
        { op: "Add", path: "members", value: [{ value: bob }] },
      ]);
      expect(added.status).toBe(200);
      expect(memberIds(added.body)).toEqual([alice, bob, carol].sort());

      const removed = await patchGroup(created.body.id, [
        { op: "Remove", path: "members", value: [{ value: bob }] },
      ]);
      expect(removed.status).toBe(200);
      expect(memberIds(removed.body)).toEqual([alice, carol].sort());

      const flagged = await patchGroup(created.body.id, [
        { op: "remove", path: `members[value eq "${alice}"]` },
      ]);
      expect(flagged.status).toBe(200);
      expect(memberIds(flagged.body)).toEqual([carol]);
    });
  });

  describe("PUT /Groups/{id}", () => {
    it("replaces displayName and the full member list", async () => {
      const created = await createGroup({
        displayName: uniqueName("put"),
        externalId: uniqueName("keep-me-not"),
        members: [{ value: alice }, { value: bob }],
      });
      const newName = uniqueName("put-renamed");
      const res = await makeAPICall<ScimGroup>(
        "PUT",
        `/api/public/scim/Groups/${created.body.id}`,
        {
          schemas: [GROUP_SCHEMA],
          displayName: newName,
          members: [{ value: bob }, { value: carol }],
        },
        auth(),
      );
      expect(res.status).toBe(200);
      expect(res.body.displayName).toBe(newName);
      expect(res.body.externalId).toBeUndefined();
      expect(memberIds(res.body)).toEqual([bob, carol].sort());
    });
  });

  describe("DELETE /Groups/{id}", () => {
    it("deletes the group", async () => {
      const created = await createGroup({
        displayName: uniqueName("delete"),
        members: [{ value: alice }],
      });
      const res = await makeAPICall(
        "DELETE",
        `/api/public/scim/Groups/${created.body.id}`,
        undefined,
        auth(),
      );
      expect(res.status).toBe(204);
      const after = await makeAPICall(
        "GET",
        `/api/public/scim/Groups/${created.body.id}`,
        undefined,
        auth(),
      );
      expect(after.status).toBe(404);
    });

    it("cannot delete a group of another organization", async () => {
      const created = await createGroup({ displayName: uniqueName("delete") });
      const res = await makeAPICall(
        "DELETE",
        `/api/public/scim/Groups/${created.body.id}`,
        undefined,
        otherAuth(),
      );
      expect(res.status).toBe(404);
      expect(await prisma.group.count({ where: { id: created.body.id } })).toBe(
        1,
      );
    });
  });

  describe("authorization and isolation negatives", () => {
    const hobbyOrgId = `scim-groups-hobby-org-${randomUUID().substring(0, 8)}`;
    const hobbyApiKey = `pk-lf-org-${randomUUID().substring(0, 8)}`;
    const hobbySecretKey = `sk-lf-org-${randomUUID().substring(0, 8)}`;

    // Every SCIM Groups route, with a body that would mutate the group if accepted
    const routes = (id: string, member: string) =>
      [
        ["GET", "/api/public/scim/Groups", undefined],
        [
          "POST",
          "/api/public/scim/Groups",
          {
            schemas: [GROUP_SCHEMA],
            displayName: uniqueName("denied"),
            members: [{ value: member }],
          },
        ],
        ["GET", `/api/public/scim/Groups/${id}`, undefined],
        [
          "PUT",
          `/api/public/scim/Groups/${id}`,
          {
            schemas: [GROUP_SCHEMA],
            displayName: uniqueName("denied"),
            members: [{ value: member }],
          },
        ],
        [
          "PATCH",
          `/api/public/scim/Groups/${id}`,
          {
            schemas: [PATCH_SCHEMA],
            Operations: [
              { op: "replace", path: "displayName", value: "denied" },
              { op: "add", path: "members", value: [{ value: member }] },
            ],
          },
        ],
        ["DELETE", `/api/public/scim/Groups/${id}`, undefined],
      ] as const;

    const snapshot = (id: string) =>
      prisma.group.findUnique({
        where: { id },
        select: {
          displayName: true,
          members: { select: { organizationMembership: true } },
        },
      });

    const groupCount = (org: string) =>
      prisma.group.count({ where: { orgId: org } });

    beforeAll(async () => {
      const keyCreator = await prisma.user.create({
        data: { email: `apikey-creator-${randomUUID()}@example.com` },
      });
      await prisma.organization.create({
        data: {
          id: hobbyOrgId,
          name: "SCIM groups hobby org",
          cloudConfig: { plan: "Hobby" },
        },
      });
      await createApiKey(prisma, {
        tenant: OrganizationId(hobbyOrgId),
        scope: OrganizationId(hobbyOrgId),
        role: SystemRoleId("LEGACY_ORGANIZATION_API_KEY"),
        createdBy: UserId(keyCreator.id),
        predefinedKeys: { publicKey: hobbyApiKey, secretKey: hobbySecretKey },
      });
    });

    afterAll(async () => {
      await prisma.organization.delete({ where: { id: hobbyOrgId } });
    });

    it.each([
      [
        "a wrong secret key",
        401,
        () => createBasicAuthHeader(orgApiKey, `${orgSecretKey}-wrong`),
      ],
      [
        "a project API key",
        403,
        () => createBasicAuthHeader("pk-lf-1234567890", "sk-lf-1234567890"),
      ],
    ])(
      "rejects %s on every route and changes nothing",
      async (_name, status, credentials) => {
        const created = await createGroup({
          displayName: uniqueName("authz"),
          members: [{ value: alice }],
        });
        const before = await snapshot(created.body.id);
        const countBefore = await groupCount(orgId);

        for (const [method, path, body] of routes(created.body.id, bob)) {
          const res = await makeAPICall<{ schemas: string[] }>(
            method,
            path,
            body,
            credentials(),
          );
          expect({ method, path, status: res.status }).toEqual({
            method,
            path,
            status,
          });
          expect(res.body.schemas).toEqual([
            "urn:ietf:params:scim:api:messages:2.0:Error",
          ]);
        }

        expect(await snapshot(created.body.id)).toEqual(before);
        expect(await groupCount(orgId)).toBe(countBefore);
      },
    );

    it("rejects an org key on a plan without admin-api on every route and changes nothing", async () => {
      const hobbyMember = await createUserInOrg(hobbyOrgId);
      const group = await prisma.group.create({
        data: {
          orgId: hobbyOrgId,
          displayName: uniqueName("hobby"),
          source: "SCIM",
        },
      });
      const before = await snapshot(group.id);

      for (const [method, path, body] of routes(group.id, hobbyMember)) {
        const res = await makeAPICall<{ detail: string }>(
          method,
          path,
          body,
          createBasicAuthHeader(hobbyApiKey, hobbySecretKey),
        );
        expect({ method, path, status: res.status }).toEqual({
          method,
          path,
          status: 403,
        });
        expect(res.body.detail).toBe(
          "This feature is not available on your current plan.",
        );
      }

      expect(await snapshot(group.id)).toEqual(before);
      expect(await groupCount(hobbyOrgId)).toBe(1);
    });

    it("PUT and PATCH from another organization return 404 and change nothing", async () => {
      const created = await createGroup({
        displayName: uniqueName("cross"),
        members: [{ value: alice }],
      });
      const before = await snapshot(created.body.id);
      const updates = routes(created.body.id, outsider).filter(
        ([method]) => method === "PUT" || method === "PATCH",
      );
      expect(updates).toHaveLength(2);

      for (const [method, path, body] of updates) {
        const res = await makeAPICall(method, path, body, otherAuth());
        expect({ method, status: res.status }).toEqual({ method, status: 404 });
      }
      expect(await snapshot(created.body.id)).toEqual(before);
    });

    it("PUT with a member of another organization returns 400 and changes nothing", async () => {
      const created = await createGroup({
        displayName: uniqueName("put-outsider"),
        members: [{ value: alice }],
      });
      const before = await snapshot(created.body.id);

      const res = await makeAPICall(
        "PUT",
        `/api/public/scim/Groups/${created.body.id}`,
        {
          schemas: [GROUP_SCHEMA],
          displayName: uniqueName("renamed"),
          members: [{ value: bob }, { value: outsider }],
        },
        auth(),
      );
      expect(res.status).toBe(400);
      expect(await snapshot(created.body.id)).toEqual(before);
    });
  });

  describe("groups created in the Langfuse UI (source MANUAL)", () => {
    it("are invisible to SCIM: not listed, not readable, not changeable, not deletable", async () => {
      const displayName = uniqueName("manual");
      const manual = await prisma.group.create({
        data: { orgId, displayName, source: "MANUAL" },
      });
      const path = `/api/public/scim/Groups/${manual.id}`;

      const listed = await makeAPICall<ScimList>(
        "GET",
        `/api/public/scim/Groups?filter=${encodeURIComponent(`displayName eq "${displayName}"`)}`,
        undefined,
        auth(),
      );
      expect(listed.body.totalResults).toBe(0);
      expect((await makeAPICall("GET", path, undefined, auth())).status).toBe(
        404,
      );
      expect(
        (
          await makeAPICall(
            "PATCH",
            path,
            {
              schemas: [PATCH_SCHEMA],
              Operations: [
                { op: "add", path: "members", value: [{ value: alice }] },
              ],
            },
            auth(),
          )
        ).status,
      ).toBe(404);
      expect(
        (await makeAPICall("DELETE", path, undefined, auth())).status,
      ).toBe(404);

      expect(
        await prisma.group.findUnique({
          where: { id: manual.id },
          select: { displayName: true, _count: { select: { members: true } } },
        }),
      ).toEqual({ displayName, _count: { members: 0 } });
    });
  });

  it("drops group memberships when the user is deprovisioned from the org", async () => {
    const dave = await createUserInOrg(orgId);
    const created = await createGroup({
      displayName: uniqueName("deprovision"),
      members: [{ value: dave }, { value: alice }],
    });
    const res = await makeAPICall(
      "DELETE",
      `/api/public/scim/Users/${dave}`,
      undefined,
      auth(),
    );
    expect(res.status).toBe(204);

    const group = await makeAPICall<ScimGroup>(
      "GET",
      `/api/public/scim/Groups/${created.body.id}`,
      undefined,
      auth(),
    );
    expect(memberIds(group.body)).toEqual([alice]);
  });
});
