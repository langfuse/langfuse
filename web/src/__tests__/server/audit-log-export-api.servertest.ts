import { makeAPICall } from "@/src/__tests__/test-utils";
import { prisma } from "@langfuse/shared/src/db";
import { randomUUID } from "crypto";
import {
  createApiKey,
  createBasicAuthHeader,
} from "@langfuse/shared/src/server";
import {
  OrganizationId,
  ProjectId,
  SystemRoleId,
  UserId,
} from "@langfuse/shared/rbac";
import { decrypt } from "@langfuse/shared/encryption";

const URL = "/api/public/organizations/audit-log-export";

const validConfig = {
  type: "S3" as const,
  bucketName: "audit-bucket",
  endpoint: null,
  region: "us-east-1",
  accessKeyId: "AKIA123456789",
  secretAccessKey: "secret123456789",
  prefix: "audit-export/",
  exportFrequency: "hourly" as const,
  enabled: true,
  forcePathStyle: false,
  fileType: "CSV" as const,
  exportMode: "FULL_HISTORY" as const,
};

type ExportResponse = Record<string, unknown> & {
  id: string;
  orgId: string;
  exportFieldGroups: string[];
};

const creatorIds: string[] = [];

async function createOrgWithKey(plan: string) {
  const org = await prisma.organization.create({
    data: {
      name: `Audit Export API Org ${randomUUID().substring(0, 8)}`,
      cloudConfig: { plan },
    },
  });
  const project = await prisma.project.create({
    data: { name: `Audit Export API Project ${randomUUID()}`, orgId: org.id },
  });
  const creator = await prisma.user.create({
    data: { email: `apikey-creator-${randomUUID()}@example.com` },
  });
  creatorIds.push(creator.id);
  const key = await createApiKey(prisma, {
    tenant: OrganizationId(org.id),
    scope: OrganizationId(org.id),
    role: SystemRoleId("LEGACY_ORGANIZATION_API_KEY"),
    createdBy: UserId(creator.id),
    name: "Audit log export API test key",
    predefinedKeys: {
      publicKey: `pk-lf-audit-${randomUUID().substring(0, 8)}`,
      secretKey: `sk-lf-audit-${randomUUID().substring(0, 8)}`,
    },
  });
  return {
    orgId: org.id,
    projectId: project.id,
    creatorId: creator.id,
    apiKeyId: key.id,
    auth: createBasicAuthHeader(key.publicKey, key.secretKey),
  };
}

describe("Audit log export API", () => {
  let enterprise: Awaited<ReturnType<typeof createOrgWithKey>>;
  let other: Awaited<ReturnType<typeof createOrgWithKey>>;

  beforeAll(async () => {
    enterprise = await createOrgWithKey("Enterprise");
    other = await createOrgWithKey("Enterprise");
  });

  // Each organization holds at most one export, so a test that fails midway
  // must not leave its row to the next.
  afterEach(async () => {
    await prisma.blobStorageIntegration.deleteMany({
      where: { orgId: { in: [enterprise.orgId, other.orgId] } },
    });
  });

  afterAll(async () => {
    await prisma.organization.deleteMany({
      where: { id: { in: [enterprise.orgId, other.orgId] } },
    });
    await prisma.user.deleteMany({ where: { id: { in: creatorIds } } });
  });

  it("creates, reads, updates and deletes the organization's export", async () => {
    const auditWhere = {
      orgId: enterprise.orgId,
      apiKeyId: enterprise.apiKeyId,
      resourceType: "blobStorageIntegration",
    };

    const missing = await makeAPICall("GET", URL, undefined, enterprise.auth);
    expect(missing.status).toBe(404);

    // A create without field groups selects all of them.
    const created = await makeAPICall<ExportResponse>(
      "PUT",
      URL,
      validConfig,
      enterprise.auth,
    );
    expect(created.status).toBe(200);
    expect(created.body).toMatchObject({
      orgId: enterprise.orgId,
      type: "S3",
      bucketName: "audit-bucket",
      prefix: "audit-export/",
      fileType: "CSV",
      compressed: true,
      authType: "ACCESS_KEYS",
      exportFieldGroups: ["audit_changes", "audit_access"],
    });
    expect(created.body).not.toHaveProperty("secretAccessKey");
    expect(created.body).not.toHaveProperty("projectId");
    expect(created.body).not.toHaveProperty("exportSource");

    const row = await prisma.blobStorageIntegration.findUniqueOrThrow({
      where: { orgId: enterprise.orgId },
    });
    expect(row).toMatchObject({
      id: created.body.id,
      scope: "ORGANIZATION",
      projectId: null,
    });
    expect(decrypt(row.secretAccessKey!)).toBe("secret123456789");

    const read = await makeAPICall<ExportResponse>(
      "GET",
      URL,
      undefined,
      enterprise.auth,
    );
    expect(read.status).toBe(200);
    expect(read.body).toMatchObject({
      id: created.body.id,
      syncStatus: expect.any(String),
    });

    // An update without the secret or the groups keeps the stored ones.
    const { secretAccessKey: _omitted, ...withoutSecret } = validConfig;
    const updated = await makeAPICall<ExportResponse>(
      "PUT",
      URL,
      { ...withoutSecret, exportFrequency: "daily" },
      enterprise.auth,
    );
    expect(updated.status).toBe(200);
    expect(updated.body).toMatchObject({
      id: created.body.id,
      exportFrequency: "daily",
      exportFieldGroups: ["audit_changes", "audit_access"],
    });
    const updatedRow = await prisma.blobStorageIntegration.findUniqueOrThrow({
      where: { orgId: enterprise.orgId },
    });
    expect(decrypt(updatedRow.secretAccessKey!)).toBe("secret123456789");

    const narrowed = await makeAPICall<ExportResponse>(
      "PUT",
      URL,
      { ...withoutSecret, exportFieldGroups: ["audit_changes"] },
      enterprise.auth,
    );
    expect(narrowed.body.exportFieldGroups).toEqual(["audit_changes"]);

    expect(
      await prisma.auditLog.count({
        where: { ...auditWhere, resourceId: created.body.id },
      }),
    ).toBe(3);

    const deleted = await makeAPICall<{ message: string }>(
      "DELETE",
      URL,
      undefined,
      enterprise.auth,
    );
    expect(deleted.status).toBe(200);
    expect(
      await prisma.blobStorageIntegration.findUnique({
        where: { orgId: enterprise.orgId },
      }),
    ).toBeNull();
    expect(
      await prisma.auditLog.count({
        where: { ...auditWhere, resourceId: created.body.id, action: "delete" },
      }),
    ).toBe(1);

    const deletedAgain = await makeAPICall(
      "DELETE",
      URL,
      undefined,
      enterprise.auth,
    );
    expect(deletedAgain.status).toBe(404);
  });

  it("rejects owner fields and invalid configurations", async () => {
    for (const body of [
      { ...validConfig, projectId: enterprise.projectId },
      { ...validConfig, orgId: other.orgId },
      { ...validConfig, exportSource: "OBSERVATIONS_V2" },
      { ...validConfig, exportFieldGroups: ["core"] },
      { ...validConfig, exportMode: "FROM_CUSTOM_DATE" },
      { ...validConfig, prefix: "no-trailing-slash" },
    ]) {
      const result = await makeAPICall("PUT", URL, body, enterprise.auth);
      expect(result.status).toBe(400);
    }
    expect(
      await prisma.blobStorageIntegration.findUnique({
        where: { orgId: enterprise.orgId },
      }),
    ).toBeNull();
  });

  it("only exposes the export to its own organization", async () => {
    await makeAPICall("PUT", URL, validConfig, enterprise.auth);
    const row = await prisma.blobStorageIntegration.findUniqueOrThrow({
      where: { orgId: enterprise.orgId },
    });

    const otherRead = await makeAPICall("GET", URL, undefined, other.auth);
    expect(otherRead.status).toBe(404);

    // The project export endpoints never return the organization's row.
    const projectList = await makeAPICall<{ data: { id: string }[] }>(
      "GET",
      "/api/public/integrations/blob-storage",
      undefined,
      enterprise.auth,
    );
    expect(projectList.status).toBe(200);
    expect(projectList.body.data).toEqual([]);
    const projectStatus = await makeAPICall(
      "GET",
      `/api/public/integrations/blob-storage/${row.id}`,
      undefined,
      enterprise.auth,
    );
    expect(projectStatus.status).toBe(404);

    await prisma.blobStorageIntegration.delete({ where: { id: row.id } });
  });

  it("rejects a project API key", async () => {
    const projectKey = await createApiKey(prisma, {
      tenant: OrganizationId(enterprise.orgId),
      scope: ProjectId(enterprise.projectId),
      role: SystemRoleId("LEGACY_PROJECT_API_KEY"),
      createdBy: UserId(enterprise.creatorId),
      name: "Audit log export project key",
      predefinedKeys: {
        publicKey: `pk-lf-audit-proj-${randomUUID().substring(0, 8)}`,
        secretKey: `sk-lf-audit-proj-${randomUUID().substring(0, 8)}`,
      },
    });
    const auth = createBasicAuthHeader(
      projectKey.publicKey,
      projectKey.secretKey,
    );

    for (const method of ["GET", "PUT", "DELETE"] as const) {
      const result = await makeAPICall(method, URL, validConfig, auth);
      expect([401, 403]).toContain(result.status);
    }
  });

  it("lets an organization without the entitlements read and delete, but not save", async () => {
    // Team has the admin API and blob exports, but not audit logs.
    const team = await createOrgWithKey("Team");
    try {
      const denied = await makeAPICall("PUT", URL, validConfig, team.auth);
      expect(denied.status).toBe(403);

      await prisma.blobStorageIntegration.create({
        data: {
          scope: "ORGANIZATION",
          orgId: team.orgId,
          type: "S3",
          bucketName: "audit-bucket",
          region: "us-east-1",
          prefix: "",
          exportFrequency: "hourly",
          enabled: true,
          forcePathStyle: false,
          fileType: "CSV",
          exportMode: "FULL_HISTORY",
          exportFieldGroups: ["audit_changes"],
        },
      });
      const read = await makeAPICall<ExportResponse>(
        "GET",
        URL,
        undefined,
        team.auth,
      );
      expect(read.status).toBe(200);
      expect(read.body.exportFieldGroups).toEqual(["audit_changes"]);

      const deleted = await makeAPICall("DELETE", URL, undefined, team.auth);
      expect(deleted.status).toBe(200);
    } finally {
      await prisma.organization.delete({ where: { id: team.orgId } });
    }
  });

  it("rejects every method on a plan without the admin API", async () => {
    const pro = await createOrgWithKey("Pro");
    try {
      for (const method of ["GET", "PUT", "DELETE"] as const) {
        const result = await makeAPICall(method, URL, validConfig, pro.auth);
        expect(result.status).toBe(403);
      }
    } finally {
      await prisma.organization.delete({ where: { id: pro.orgId } });
    }
  });
});
