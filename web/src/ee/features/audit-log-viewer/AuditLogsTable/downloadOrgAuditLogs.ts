import { exportOptions, type BatchExportFileFormat } from "@langfuse/shared";
import { env } from "@/src/env.mjs";
import { type ToastErrorAnalytics } from "@/src/features/notifications/toastAnalytics";

class OrgAuditLogDownloadError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

function hasErrorMessage(value: unknown): value is { message: string } {
  return (
    typeof value === "object" &&
    value !== null &&
    "message" in value &&
    typeof value.message === "string"
  );
}

export function classifyOrgAuditLogDownloadError(
  error: unknown,
): Omit<ToastErrorAnalytics, "operation"> {
  if (!(error instanceof OrgAuditLogDownloadError)) {
    return { errorOrigin: "network", errorCategory: "transient" };
  }
  const backend = (
    errorCategory: ToastErrorAnalytics["errorCategory"],
  ): Omit<ToastErrorAnalytics, "operation"> => ({
    errorOrigin: "backend",
    errorCategory,
    httpStatus: error.status,
  });
  switch (error.status) {
    case 401:
    case 403:
      return backend("permission");
    case 404:
      return backend("product_state");
    case 429:
      return backend("rate_limit");
    // The route rejects only an organization with too many events this way.
    case 400:
      return backend("resource_limit");
    case 408:
    case 502:
    case 503:
    case 504:
      return {
        errorOrigin: "network",
        errorCategory: "transient",
        httpStatus: error.status,
      };
    default:
      return backend("internal");
  }
}

export async function downloadOrgAuditLogs(params: {
  orgId: string;
  format: BatchExportFileFormat;
}) {
  const query = new URLSearchParams({ format: params.format });
  const response = await fetch(
    `${env.NEXT_PUBLIC_BASE_PATH ?? ""}/api/organization/${encodeURIComponent(params.orgId)}/audit-logs/download?${query.toString()}`,
    { method: "GET", credentials: "same-origin" },
  );

  if (!response.ok) {
    const errorBody: unknown = await response.json().catch(() => null);
    throw new OrgAuditLogDownloadError(
      hasErrorMessage(errorBody)
        ? errorBody.message
        : "Failed to download audit logs",
      response.status,
    );
  }

  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `organization-audit-logs-${new Date().toISOString().slice(0, 10)}.${exportOptions[params.format].extension}`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
