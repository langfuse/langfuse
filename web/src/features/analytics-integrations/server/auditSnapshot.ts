import {
  type BlobStorageIntegration,
  type MixpanelIntegration,
  type PosthogIntegration,
} from "@langfuse/shared/src/db";

// Audit log snapshots of the export integrations: the destination, the export
// settings, and the sync status, so an audit log row shows what a save
// changed, including whether it re-enabled an integration the worker had
// disabled. Secrets, encrypted tokens and generated external IDs are never
// copied; a snapshot only records whether a secret is stored. Facts a row
// cannot show, such as whether the request sent a new secret, go under
// `after.request`.

const USER_AGENT_MAX_LENGTH = 512;

/**
 * Reads a public API caller's user agent for an audit log row, capped in
 * length. It tells SDKs, scripts and IaC tools apart.
 */
export function auditUserAgent(
  header: string | string[] | undefined,
): string | undefined {
  const userAgent = Array.isArray(header) ? header[0] : header;
  return userAgent?.slice(0, USER_AGENT_MAX_LENGTH) || undefined;
}

export const BLOB_STORAGE_INTEGRATION_AUDIT_SELECT = {
  enabled: true,
  type: true,
  bucketName: true,
  prefix: true,
  region: true,
  endpoint: true,
  forcePathStyle: true,
  authType: true,
  accessKeyId: true,
  roleArn: true,
  secretAccessKey: true,
  exportFrequency: true,
  fileType: true,
  exportMode: true,
  exportStartDate: true,
  exportSource: true,
  exportFieldGroups: true,
  compressed: true,
  backfill: true,
  lastSyncAt: true,
  nextSyncAt: true,
  lastError: true,
  lastErrorAt: true,
} as const;

export function toBlobStorageIntegrationAuditSnapshot(
  integration: Pick<
    BlobStorageIntegration,
    keyof typeof BLOB_STORAGE_INTEGRATION_AUDIT_SELECT
  >,
) {
  return {
    enabled: integration.enabled,
    type: integration.type,
    bucketName: integration.bucketName,
    prefix: integration.prefix,
    region: integration.region,
    endpoint: integration.endpoint,
    forcePathStyle: integration.forcePathStyle,
    authType: integration.authType,
    // An identifier, not a secret: the public API returns it as well.
    accessKeyId: integration.accessKeyId,
    roleArn: integration.roleArn,
    hasSecretAccessKey: integration.secretAccessKey !== null,
    exportFrequency: integration.exportFrequency,
    fileType: integration.fileType,
    exportMode: integration.exportMode,
    exportStartDate: integration.exportStartDate,
    exportSource: integration.exportSource,
    exportFieldGroups: integration.exportFieldGroups,
    compressed: integration.compressed,
    backfill: integration.backfill,
    lastSyncAt: integration.lastSyncAt,
    nextSyncAt: integration.nextSyncAt,
    lastError: integration.lastError,
    lastErrorAt: integration.lastErrorAt,
  };
}

export const POSTHOG_INTEGRATION_AUDIT_SELECT = {
  enabled: true,
  posthogHostName: true,
  exportSource: true,
  backfill: true,
  lastSyncAt: true,
  lastError: true,
  lastErrorAt: true,
} as const;

export function toPosthogIntegrationAuditSnapshot(
  integration: Pick<
    PosthogIntegration,
    keyof typeof POSTHOG_INTEGRATION_AUDIT_SELECT
  >,
) {
  return {
    enabled: integration.enabled,
    posthogHostName: integration.posthogHostName,
    exportSource: integration.exportSource,
    backfill: integration.backfill,
    lastSyncAt: integration.lastSyncAt,
    lastError: integration.lastError,
    lastErrorAt: integration.lastErrorAt,
  };
}

export const MIXPANEL_INTEGRATION_AUDIT_SELECT = {
  enabled: true,
  mixpanelRegion: true,
  exportSource: true,
  backfill: true,
  lastSyncAt: true,
} as const;

export function toMixpanelIntegrationAuditSnapshot(
  integration: Pick<
    MixpanelIntegration,
    keyof typeof MIXPANEL_INTEGRATION_AUDIT_SELECT
  >,
) {
  return {
    enabled: integration.enabled,
    mixpanelRegion: integration.mixpanelRegion,
    exportSource: integration.exportSource,
    backfill: integration.backfill,
    lastSyncAt: integration.lastSyncAt,
  };
}
