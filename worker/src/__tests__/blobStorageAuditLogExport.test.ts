import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "crypto";
import { gunzipSync } from "node:zlib";
import { parse as parseCsv } from "csv-parse/sync";
import {
  QueueJobs,
  StorageService,
  StorageServiceFactory,
  convertDateToClickhouseDateTime,
  createAuditLogsCh,
  createOrgProjectAndApiKey,
  storageKeys,
} from "@langfuse/shared/src/server";
import { prisma, type Prisma } from "@langfuse/shared/src/db";
import {
  BlobStorageExportMode,
  BlobStorageIntegrationFileType,
  BlobStorageIntegrationType,
} from "@langfuse/shared";
import { encrypt } from "@langfuse/shared/encryption";
import { env } from "../env";
import { handleBlobStorageIntegrationOrgJob } from "../features/blobstorage/handleBlobStorageIntegrationOrgJob";
import { getAuditLogExportMinInsertedAt } from "../features/blobstorage/exportWindow";

const HOUR_MS = 60 * 60 * 1000;

const makeOrgJob = (orgId: string) =>
  ({
    id: randomUUID(),
    attemptsMade: 0,
    opts: { attempts: 1 },
    data: {
      id: randomUUID(),
      name: QueueJobs.BlobStorageIntegrationOrgProcessingJob,
      timestamp: new Date(),
      payload: { orgId },
    },
  }) as unknown as Parameters<typeof handleBlobStorageIntegrationOrgJob>[0];

describe("organization audit log export", () => {
  const bucketName = env.LANGFUSE_S3_EVENT_UPLOAD_BUCKET || "";
  const region = env.LANGFUSE_S3_EVENT_UPLOAD_REGION || "auto";
  const minioEndpoint = "http://localhost:9090";
  let storage: StorageService;
  let prefix: string | null = null;

  beforeAll(() => {
    storage = StorageServiceFactory.getInstance({
      credentials: storageKeys("minio", "miniosecret"),
      bucketName,
      endpoint: minioEndpoint,
      region,
      forcePathStyle: true,
      useAzureBlob: false,
    });
  });

  // An hourly export of the organization to the local MinIO bucket, by default
  // uncompressed JSONL.
  const createOrgExport = (
    data: Pick<
      Prisma.BlobStorageIntegrationUncheckedCreateInput,
      | "orgId"
      | "lastSyncAt"
      | "exportFieldGroups"
      | "exportMode"
      | "exportStartDate"
      | "createdAt"
      | "fileType"
      | "compressed"
    >,
  ) =>
    prisma.blobStorageIntegration.create({
      data: {
        scope: "ORGANIZATION",
        type: BlobStorageIntegrationType.S3,
        bucketName,
        prefix,
        accessKeyId: "minio",
        secretAccessKey: encrypt("miniosecret"),
        region,
        endpoint: minioEndpoint,
        forcePathStyle: true,
        enabled: true,
        exportFrequency: "hourly",
        fileType: BlobStorageIntegrationFileType.JSONL,
        compressed: false,
        nextSyncAt: data.lastSyncAt,
        ...data,
      },
    });

  afterEach(async () => {
    if (!prefix) return;
    const files = await storage.listFiles(prefix);
    if (files.length > 0) await storage.deleteFiles(files.map((f) => f.file));
    prefix = null;
  });

  it("exports the organization's customer-visible events stored in the insert-time window", async () => {
    const { orgId, projectId } = await createOrgProjectAndApiKey();
    const { orgId: otherOrgId } = await createOrgProjectAndApiKey();
    prefix = `${randomUUID()}/`;

    // Hourly: the window is [lastSyncAt, lastSyncAt + 1h), well before the
    // lag buffer.
    const windowStart = new Date(Date.now() - 3 * HOUR_MS);
    const windowEnd = new Date(windowStart.getTime() + HOUR_MS);
    const insertedAt = (date: Date) => ({
      inserted_at: convertDateToClickhouseDateTime(date),
    });
    const inWindow = new Date(windowStart.getTime() + 30 * 60 * 1000);

    const [orgEvent, projectEvent] = await createAuditLogsCh([
      { org_id: orgId, after: '{"name":"a"}', ...insertedAt(windowStart) },
      { org_id: orgId, project_id: projectId, ...insertedAt(inWindow) },
      { org_id: orgId, ...insertedAt(windowEnd) },
      { org_id: orgId, support_access: true, ...insertedAt(inWindow) },
      { org_id: otherOrgId, ...insertedAt(inWindow) },
    ]);

    await createOrgExport({
      orgId,
      exportFieldGroups: ["audit_snapshots"],
      lastSyncAt: windowStart,
    });

    await handleBlobStorageIntegrationOrgJob(makeOrgJob(orgId));

    const files = await storage.listFiles(prefix);
    const dataFile = files.find((f) => f.file.includes("/audit_logs/"));
    const manifestFile = files.find((f) => f.file.includes("/manifests/"));
    expect(dataFile?.file).toMatch(
      new RegExp(`^${prefix}${orgId}/audit_logs/.+\\.jsonl$`),
    );

    const rows = (await storage.download(dataFile!.file))
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(rows.map((row) => row.id).sort()).toEqual(
      [orgEvent.id, projectEvent.id].sort(),
    );
    const exported = rows.find((row) => row.id === orgEvent.id)!;
    expect(exported.before).toBeNull();
    expect(exported.after).toBe('{"name":"a"}');
    // Only the selected group's columns; the private ones never.
    for (const column of [
      "params",
      "resource_refs",
      "result_count",
      "ip",
      "user_agent",
      "inserted_at",
      "support_access",
    ])
      expect(exported).not.toHaveProperty(column);

    expect(manifestFile?.file).toMatch(
      new RegExp(`^${prefix}${orgId}/manifests/.+\\.json$`),
    );
    const manifest = JSON.parse(await storage.download(manifestFile!.file));
    expect(manifest).toMatchObject({
      orgId,
      windowColumn: "inserted_at",
      exportSource: "AUDIT_LOGS",
      window: {
        minTimestamp: windowStart.toISOString(),
        maxTimestamp: windowEnd.toISOString(),
      },
      tables: ["audit_logs"],
      files: [{ key: dataFile!.file, table: "audit_logs", rowCount: 2 }],
    });
    expect(manifest).not.toHaveProperty("projectId");

    const integration = await prisma.blobStorageIntegration.findUniqueOrThrow({
      where: { orgId },
    });
    expect(integration.lastSyncAt).toEqual(windowEnd);
    expect(integration.runStartedAt).toBeNull();
    expect(integration.lastError).toBeNull();
  });

  it.each([
    [BlobStorageExportMode.FROM_CUSTOM_DATE, "exportStartDate"],
    [BlobStorageExportMode.FROM_TODAY, "exportStartDate"],
    [BlobStorageExportMode.FROM_TODAY, "createdAt"],
  ] as const)(
    "exports a retried insert once and no event before the start date (%s, from %s)",
    async (exportMode, startField) => {
      const { orgId } = await createOrgProjectAndApiKey();
      prefix = `${randomUUID()}/`;
      const windowStart = new Date(Date.now() - 3 * HOUR_MS);
      const startDate = new Date(windowStart.getTime() - HOUR_MS);
      const at = convertDateToClickhouseDateTime;
      const inWindow = at(new Date(windowStart.getTime() + 30 * 60 * 1000));

      const [afterStart] = await createAuditLogsCh([
        { org_id: orgId, timestamp: at(startDate), inserted_at: inWindow },
        // Inserted in the window, as by a backfill, but older than the start.
        {
          org_id: orgId,
          timestamp: at(new Date(startDate.getTime() - HOUR_MS)),
          inserted_at: inWindow,
        },
      ]);
      // The relay retrying the same event.
      await createAuditLogsCh([{ ...afterStart, inserted_at: inWindow }]);

      await createOrgExport({
        orgId,
        exportMode,
        lastSyncAt: windowStart,
        ...(startField === "exportStartDate"
          ? { exportStartDate: startDate }
          : { exportStartDate: null, createdAt: startDate }),
      });

      await handleBlobStorageIntegrationOrgJob(makeOrgJob(orgId));

      const files = await storage.listFiles(prefix);
      const dataFile = files.find((f) => f.file.includes("/audit_logs/"));
      const manifestFile = files.find((f) => f.file.includes("/manifests/"));
      const rows = (await storage.download(dataFile!.file))
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line) as { id: string });
      expect(rows.map((row) => row.id)).toEqual([afterStart.id]);
      const manifest = JSON.parse(await storage.download(manifestFile!.file));
      expect(manifest.files).toMatchObject([{ rowCount: 1 }]);
    },
  );

  it.each([
    [BlobStorageIntegrationFileType.CSV, false, ".csv"],
    [BlobStorageIntegrationFileType.JSON, true, ".json.gz"],
    [BlobStorageIntegrationFileType.PARQUET, true, ".parquet"],
  ] as const)(
    "writes a %s file (compressed: %s) with the changes and access columns",
    async (fileType, compressed, extension) => {
      const { orgId } = await createOrgProjectAndApiKey();
      prefix = `${randomUUID()}/`;
      const windowStart = new Date(Date.now() - 3 * HOUR_MS);
      const resourceRefs = ['trace:a "quoted", ref', "trace:b"];
      await createAuditLogsCh([
        {
          org_id: orgId,
          after: '{"name":"a"}',
          params: '{"limit":2}',
          resource_refs: resourceRefs,
          result_count: 2,
          inserted_at: convertDateToClickhouseDateTime(
            new Date(windowStart.getTime() + 30 * 60 * 1000),
          ),
        },
      ]);
      await createOrgExport({
        orgId,
        fileType,
        compressed,
        exportFieldGroups: ["audit_snapshots", "audit_query_details"],
        lastSyncAt: windowStart,
      });

      await handleBlobStorageIntegrationOrgJob(makeOrgJob(orgId));

      const files = await storage.listFiles(prefix);
      const dataFile = files.find((f) => f.file.includes("/audit_logs/"))!;
      const manifestFile = files.find((f) => f.file.includes("/manifests/"))!;
      expect(dataFile.file.endsWith(extension)).toBe(true);
      const manifest = JSON.parse(await storage.download(manifestFile.file));
      expect(manifest.files).toMatchObject([{ rowCount: 1 }]);

      const bytes = Buffer.from(await storage.downloadBytes(dataFile.file));
      if (fileType === BlobStorageIntegrationFileType.PARQUET) {
        // Parquet ignores compression; its schema names the selected columns.
        expect(bytes.subarray(0, 4).toString()).toBe("PAR1");
        expect(bytes.subarray(-4).toString()).toBe("PAR1");
        for (const column of ["before", "after", "params", "resource_refs"])
          expect(bytes.includes(column)).toBe(true);
        return;
      }

      const text = (compressed ? gunzipSync(bytes) : bytes).toString("utf8");
      if (fileType === BlobStorageIntegrationFileType.CSV) {
        const [row] = parseCsv(text, { columns: true }) as Record<
          string,
          string
        >[];
        expect(row).toMatchObject({
          before: "",
          after: '{"name":"a"}',
          params: '{"limit":2}',
          result_count: "2",
        });
        expect(JSON.parse(row.resource_refs)).toEqual(resourceRefs);
        return;
      }

      expect(JSON.parse(text)).toMatchObject([
        {
          before: null,
          after: '{"name":"a"}',
          params: '{"limit":2}',
          resource_refs: resourceRefs,
          result_count: 2,
        },
      ]);
    },
  );
});

describe("getAuditLogExportMinInsertedAt", () => {
  const at = (date: Date) => convertDateToClickhouseDateTime(date);

  it("starts the first run at the oldest insert the export mode covers", async () => {
    const { orgId } = await createOrgProjectAndApiKey();
    const { orgId: otherOrgId } = await createOrgProjectAndApiKey();
    const startDate = new Date("2026-06-01T00:00:00.000Z");
    const earliest = new Date("2026-05-01T00:00:00.000Z");
    const beforeStartInsert = new Date("2026-05-15T00:00:00.000Z");
    const afterStartInsert = new Date("2026-06-02T00:00:00.000Z");
    await createAuditLogsCh([
      {
        org_id: orgId,
        timestamp: at(new Date("2026-05-14T00:00:00.000Z")),
        inserted_at: at(beforeStartInsert),
      },
      {
        org_id: orgId,
        timestamp: at(startDate),
        inserted_at: at(afterStartInsert),
      },
      // Inserted first, but not customer-visible or another organization's.
      { org_id: orgId, support_access: true, inserted_at: at(earliest) },
      { org_id: otherOrgId, inserted_at: at(earliest) },
    ]);
    const createdAt = new Date("2026-05-20T00:00:00.000Z");
    const firstRun = (
      exportMode: BlobStorageExportMode,
      exportStartDate: Date | null,
    ) =>
      getAuditLogExportMinInsertedAt({
        orgId,
        lastSyncAt: null,
        exportMode,
        exportStartDate,
        createdAt,
      });

    expect(await firstRun(BlobStorageExportMode.FULL_HISTORY, null)).toEqual(
      beforeStartInsert,
    );
    expect(
      await firstRun(BlobStorageExportMode.FROM_CUSTOM_DATE, startDate),
    ).toEqual(afterStartInsert);
    expect(await firstRun(BlobStorageExportMode.FROM_TODAY, startDate)).toEqual(
      startDate,
    );
    expect(await firstRun(BlobStorageExportMode.FROM_TODAY, null)).toEqual(
      createdAt,
    );
    // No covered event yet: the run starts now and is skipped.
    const noEventsYet = await firstRun(
      BlobStorageExportMode.FROM_CUSTOM_DATE,
      new Date(Date.now() + HOUR_MS),
    );
    expect(Math.abs(noEventsYet.getTime() - Date.now())).toBeLessThan(
      60 * 1000,
    );
  });
});
