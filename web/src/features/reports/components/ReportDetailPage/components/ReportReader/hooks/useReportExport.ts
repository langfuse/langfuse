import { type ComponentProps, useEffect, useRef, useState } from "react";
import { z } from "zod";
import { env } from "@/src/env.mjs";
import { type ResolvedReadPath } from "@/src/features/events/hooks/useReadPath";
import { showErrorToast } from "@/src/features/notifications/showErrorToast";
import { showSuccessToast } from "@/src/features/notifications/showSuccessToast";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { copyTextToClipboard } from "@/src/utils/clipboard";
import { type ReportReader } from "../ReportReader";

type ReportExportStatus = NonNullable<
  ComponentProps<typeof ReportReader>["exportActions"]
>["status"];

const ErrorResponseSchema = z.object({ message: z.string() });

class ReportExportHttpError extends Error {
  constructor(
    message: string,
    readonly httpStatus: number,
  ) {
    super(message);
  }
}

function parseContentDispositionFilename(
  header: string | null,
  fallback: string,
): string {
  if (!header) return fallback;
  const utf8Match = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1].trim());
    } catch {
      return fallback;
    }
  }
  const basicMatch = /filename="([^"]+)"/i.exec(header);
  if (basicMatch?.[1]) return basicMatch[1].trim();
  return fallback;
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function buildReportExportUrl({
  projectId,
  reportId,
  revision,
  documentId,
  format,
  mode,
}: {
  projectId: string;
  reportId: string;
  revision: number | undefined;
  documentId: string | undefined;
  format: "markdown" | "pdf";
  mode: "download" | "copy";
}) {
  const params = new URLSearchParams({
    projectId,
    format,
    mode,
  });
  if (revision !== undefined) params.set("revision", String(revision));
  if (mode === "copy" && documentId) params.set("documentId", documentId);
  return `${env.NEXT_PUBLIC_BASE_PATH ?? ""}/api/reports/${encodeURIComponent(reportId)}/export?${params.toString()}`;
}

async function fetchReportExport({
  projectId,
  reportId,
  revision,
  documentId,
  format,
  mode,
  fallbackError,
}: {
  projectId: string;
  reportId: string;
  revision: number | undefined;
  documentId: string | undefined;
  format: "markdown" | "pdf";
  mode: "download" | "copy";
  fallbackError: string;
}): Promise<Response> {
  const response = await fetch(
    buildReportExportUrl({
      projectId,
      reportId,
      revision,
      documentId,
      format,
      mode,
    }),
    { method: "GET", credentials: "same-origin" },
  );
  if (!response.ok) {
    const parsed = ErrorResponseSchema.safeParse(
      await response.json().catch(() => null),
    );
    throw new ReportExportHttpError(
      parsed.success ? parsed.data.message : fallbackError,
      response.status,
    );
  }
  return response;
}

async function writeMarkdownToClipboard(
  markdownPromise: Promise<string>,
): Promise<void> {
  if (
    typeof navigator.clipboard?.write === "function" &&
    typeof ClipboardItem !== "undefined"
  ) {
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/plain": markdownPromise.then(
            (text) => new Blob([text], { type: "text/plain" }),
          ),
        }),
      ]);
      return;
    } catch {
      // Fall through to text clipboard helper if ClipboardItem write is rejected
      // (or re-throw below if the underlying markdown fetch itself failed).
    }
  }
  await copyTextToClipboard(await markdownPromise);
}

export function useReportExport({
  projectId,
  reportId,
  revision,
  documentId,
  layoutKind,
  readPath,
}: {
  projectId: string;
  reportId: string;
  revision: number | undefined;
  documentId: string | undefined;
  layoutKind: "default" | "inbox" | undefined;
  readPath: ResolvedReadPath;
}) {
  const [status, setStatus] = useState<ReportExportStatus>("idle");
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const capture = usePostHogClientCapture();

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current) {
        clearTimeout(copiedTimerRef.current);
      }
    };
  }, []);

  const clearCopiedTimer = () => {
    if (copiedTimerRef.current) {
      clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = null;
    }
  };

  const isBusy =
    status === "downloading-markdown" ||
    status === "downloading-pdf" ||
    status === "copying";

  const handleDownloadPdf = async () => {
    if (isBusy) return;
    clearCopiedTimer();
    setStatus("downloading-pdf");
    try {
      const response = await fetchReportExport({
        projectId,
        reportId,
        revision,
        documentId: undefined,
        format: "pdf",
        mode: "download",
        fallbackError: "Failed to export report as PDF.",
      });
      const blob = await response.blob();
      const filename = parseContentDispositionFilename(
        response.headers.get("Content-Disposition"),
        "report.pdf",
      );
      triggerBlobDownload(blob, filename);
      capture("reports:export_pdf", {
        layout: layoutKind ?? "default",
        isV4: readPath === "v4",
      });
    } catch (error) {
      const httpStatus =
        error instanceof ReportExportHttpError ? error.httpStatus : undefined;
      showErrorToast(
        "Failed to export report",
        httpStatus !== undefined && error instanceof Error
          ? error.message
          : "Could not download the PDF export.",
        {
          errorOrigin: httpStatus !== undefined ? "backend" : "network",
          errorCategory: httpStatus === 403 ? "permission" : "transient",
          operation: "report.export",
          httpStatus,
        },
      );
    } finally {
      setStatus("idle");
    }
  };

  const handleDownloadMarkdown = async () => {
    if (isBusy) return;
    clearCopiedTimer();
    setStatus("downloading-markdown");
    try {
      const response = await fetchReportExport({
        projectId,
        reportId,
        revision,
        documentId: undefined,
        format: "markdown",
        mode: "download",
        fallbackError: "Failed to export report as Markdown.",
      });
      const blob = await response.blob();
      const contentType = response.headers.get("Content-Type") ?? "";
      const fallbackFilename = contentType.includes("application/zip")
        ? "report.zip"
        : "report.md";
      const filename = parseContentDispositionFilename(
        response.headers.get("Content-Disposition"),
        fallbackFilename,
      );
      triggerBlobDownload(blob, filename);
      capture("reports:export_markdown", {
        mode: "download",
        layout: layoutKind ?? "default",
        isV4: readPath === "v4",
      });
    } catch (error) {
      const httpStatus =
        error instanceof ReportExportHttpError ? error.httpStatus : undefined;
      showErrorToast(
        "Failed to export report",
        httpStatus !== undefined && error instanceof Error
          ? error.message
          : "Could not download the Markdown export.",
        {
          errorOrigin: httpStatus !== undefined ? "backend" : "network",
          errorCategory: httpStatus === 403 ? "permission" : "transient",
          operation: "report.export",
          httpStatus,
        },
      );
    } finally {
      setStatus("idle");
    }
  };

  const handleCopyMarkdown = async () => {
    if (isBusy) return;
    clearCopiedTimer();
    setStatus("copying");
    try {
      const markdownPromise = fetchReportExport({
        projectId,
        reportId,
        revision,
        documentId,
        format: "markdown",
        mode: "copy",
        fallbackError: "Failed to copy report as Markdown.",
      }).then((response) => response.text());

      await writeMarkdownToClipboard(markdownPromise);
      capture("reports:export_markdown", {
        mode: "copy",
        layout: layoutKind ?? "default",
        isV4: readPath === "v4",
      });
      setStatus("copied");
      // oxlint-disable-next-line typescript/no-deprecated -- Async Markdown fetch-and-copy from a closing dropdown menu.
      showSuccessToast({
        operation: "report.copy",
        title: "Copied as Markdown",
        description: "Report Markdown copied to clipboard.",
      });
      copiedTimerRef.current = setTimeout(() => {
        copiedTimerRef.current = null;
        setStatus("idle");
      }, 2000);
    } catch (error) {
      setStatus("idle");
      const httpStatus =
        error instanceof ReportExportHttpError ? error.httpStatus : undefined;
      showErrorToast(
        "Failed to copy Markdown",
        error instanceof Error
          ? error.message
          : "Could not copy the report as Markdown.",
        {
          errorOrigin: httpStatus !== undefined ? "backend" : "frontend",
          errorCategory: httpStatus === 403 ? "permission" : "transient",
          operation: "report.copy",
          httpStatus,
        },
      );
    }
  };

  return {
    status,
    onDownloadPdf: () => {
      handleDownloadPdf();
    },
    onDownloadMarkdown: () => {
      handleDownloadMarkdown();
    },
    onCopyMarkdown: () => {
      handleCopyMarkdown();
    },
  };
}
