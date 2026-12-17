import { assertUnreachable, BaseError } from "@langfuse/shared";
import { strToU8, zipSync } from "fflate";
import { type z } from "zod";
import {
  type InboxPropertyDisplaySchema,
  type ReportLayoutSchema,
} from "../../schema";
import { getReportProperties } from "../../fns/getReportProperties";
import { MAX_EXPORT_UNCOMPRESSED_BYTES } from "../exportLimits";
import {
  type ReportExportDocument,
  serializeReportDocumentToMarkdown,
} from "./serializeReportDocumentToMarkdown";

export type ReportExportSnapshot = {
  projectId: string;
  reportId: string;
  title: string;
  revision: number;
  editedAt: Date | null;
  appOrigin: string | undefined;
  basePath: string;
  layout: z.output<typeof ReportLayoutSchema>;
  documents: [ReportExportDocument, ...ReportExportDocument[]];
};

type ReportMarkdownExportArtifact =
  | {
      kind: "markdown";
      filename: string;
      markdown: string;
    }
  | {
      kind: "zip";
      filename: string;
      bytes: Uint8Array;
    };

type InboxPropertyDisplay = z.output<typeof InboxPropertyDisplaySchema>;

type InboxReadmeEntry = {
  filename: string;
  document: ReportExportDocument;
};

type InboxPropertyColumn = {
  key: string;
  label: string;
};

function slugifyFilename(value: string, fallback: string): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return slug || fallback;
}

function escapeHeading(value: string): string {
  return value
    .replace(/\r?\n/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\\/g, "\\\\")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/[[\]`*_~]/g, "\\$&");
}

function escapeTableCell(value: string): string {
  return value
    .replace(/\r?\n/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\\/g, "\\\\")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/[|[\]`]/g, "\\$&");
}

function getInboxPropertyDisplay(
  layout: ReportExportSnapshot["layout"],
): InboxPropertyDisplay[] | undefined {
  return layout.kind === "inbox" ? layout.propertyDisplay : undefined;
}

function allocateDocumentFilename(
  index: number,
  document: ReportExportDocument,
  usedFilenames: Set<string>,
): string {
  const prefix = String(index + 1).padStart(2, "0");
  const slug = slugifyFilename(document.title, document.documentId);
  let candidate = `${prefix}-${slug}.md`;
  let suffix = 2;
  while (usedFilenames.has(candidate)) {
    candidate = `${prefix}-${slug}-${suffix}.md`;
    suffix += 1;
  }
  usedFilenames.add(candidate);
  return candidate;
}

function resolveInboxPropertyColumns(
  entries: InboxReadmeEntry[],
  propertyDisplay: InboxPropertyDisplay[] | undefined,
): InboxPropertyColumn[] {
  if (propertyDisplay) {
    return propertyDisplay.map(({ key, label }) => ({ key, label }));
  }

  const discoveredKeys = new Set(
    entries.flatMap(({ document }) =>
      getReportProperties(document.properties, undefined).map(({ key }) => key),
    ),
  );
  return Array.from(discoveredKeys, (key) => ({ key, label: key }));
}

function buildInboxReadmeRow(
  { filename, document }: InboxReadmeEntry,
  propertyColumns: InboxPropertyColumn[],
  propertyDisplay: InboxPropertyDisplay[] | undefined,
): string {
  const propertyValues = new Map(
    getReportProperties(document.properties, propertyDisplay).map((entry) => [
      entry.key,
      entry.text ?? "",
    ]),
  );
  const link = `[${escapeTableCell(document.title)}](./${filename})`;
  const cells = [
    link,
    ...propertyColumns.map(({ key }) =>
      escapeTableCell(propertyValues.get(key) ?? ""),
    ),
  ];
  return `| ${cells.join(" | ")} |`;
}

function buildInboxReadme({
  snapshot,
  entries,
}: {
  snapshot: ReportExportSnapshot;
  entries: InboxReadmeEntry[];
}): string {
  const heading = `# ${escapeHeading(snapshot.title)}`;
  const propertyDisplay = getInboxPropertyDisplay(snapshot.layout);
  const propertyColumns = resolveInboxPropertyColumns(entries, propertyDisplay);
  const headers = ["Document", ...propertyColumns.map(({ label }) => label)];
  const separator = headers.map(() => "---");
  const rows = entries.map((entry) =>
    buildInboxReadmeRow(entry, propertyColumns, propertyDisplay),
  );

  const table = [
    `| ${headers.map(escapeTableCell).join(" | ")} |`,
    `| ${separator.join(" | ")} |`,
    ...rows,
  ].join("\n");

  return `${heading}\n\n${table}\n`;
}

function assertWithinExportByteBudget(bytes: number): void {
  if (bytes > MAX_EXPORT_UNCOMPRESSED_BYTES) {
    throw new BaseError(
      "PayloadTooLargeError",
      413,
      "Report export exceeds maximum size limit.",
      true,
    );
  }
}

function createZipArtifact({
  filename,
  files,
  mtime,
}: {
  filename: string;
  files: Record<string, Uint8Array>;
  mtime: Date;
}): ReportMarkdownExportArtifact {
  let totalBytes = 0;
  for (const content of Object.values(files)) {
    totalBytes += content.byteLength;
    assertWithinExportByteBudget(totalBytes);
  }
  return {
    kind: "zip",
    filename,
    bytes: zipSync(files, { level: 6, mtime }),
  };
}

function buildCopyExport({
  snapshot,
  reportSlug,
}: {
  snapshot: ReportExportSnapshot;
  reportSlug: string;
}): ReportMarkdownExportArtifact {
  const [document] = snapshot.documents;
  const { markdown } = serializeReportDocumentToMarkdown({
    reportTitle: snapshot.title,
    includeReportTitleHeading: snapshot.layout.kind === "default",
    document,
    propertyDisplay: getInboxPropertyDisplay(snapshot.layout),
    chartMode: "inline",
    assetPrefix: "",
    usedAssetPaths: new Set(),
    links: {
      projectId: snapshot.projectId,
      reportId: snapshot.reportId,
      revision: snapshot.revision,
      appOrigin: snapshot.appOrigin,
      basePath: snapshot.basePath,
    },
  });
  assertWithinExportByteBudget(Buffer.byteLength(markdown, "utf8"));

  return {
    kind: "markdown",
    filename: `${reportSlug}.md`,
    markdown,
  };
}

function buildDefaultDownloadExport({
  snapshot,
  reportSlug,
  mtime,
}: {
  snapshot: ReportExportSnapshot;
  reportSlug: string;
  mtime: Date;
}): ReportMarkdownExportArtifact {
  const [document] = snapshot.documents;
  const { markdown, assets } = serializeReportDocumentToMarkdown({
    reportTitle: snapshot.title,
    includeReportTitleHeading: true,
    document,
    propertyDisplay: undefined,
    chartMode: "bundle",
    assetPrefix: "",
    usedAssetPaths: new Set(),
    links: {
      projectId: snapshot.projectId,
      reportId: snapshot.reportId,
      revision: snapshot.revision,
      appOrigin: snapshot.appOrigin,
      basePath: snapshot.basePath,
    },
  });

  if (assets.length === 0) {
    assertWithinExportByteBudget(Buffer.byteLength(markdown, "utf8"));
    return {
      kind: "markdown",
      filename: `${reportSlug}.md`,
      markdown,
    };
  }

  const markdownBytes = strToU8(markdown);
  let totalBytes = markdownBytes.byteLength;
  assertWithinExportByteBudget(totalBytes);
  const files: Record<string, Uint8Array> = {
    [`${reportSlug}.md`]: markdownBytes,
  };
  for (const asset of assets) {
    const assetBytes = strToU8(asset.content);
    totalBytes += assetBytes.byteLength;
    assertWithinExportByteBudget(totalBytes);
    files[asset.path] = assetBytes;
  }

  return createZipArtifact({ filename: `${reportSlug}.zip`, files, mtime });
}

function buildInboxDownloadExport({
  snapshot,
  reportSlug,
  mtime,
}: {
  snapshot: ReportExportSnapshot;
  reportSlug: string;
  mtime: Date;
}): ReportMarkdownExportArtifact {
  const propertyDisplay = getInboxPropertyDisplay(snapshot.layout);
  const usedFilenames = new Set<string>(["README.md"]);
  const usedAssetPaths = new Set<string>();
  const files: Record<string, Uint8Array> = {};
  const readmeEntries: InboxReadmeEntry[] = snapshot.documents.map(
    (document, index) => ({
      filename: allocateDocumentFilename(index, document, usedFilenames),
      document,
    }),
  );
  const documentFilenames = new Map(
    readmeEntries.map(({ filename, document }) => [
      document.documentId,
      filename,
    ]),
  );
  let totalBytes = 0;

  for (const { filename, document } of readmeEntries) {
    const { markdown, assets } = serializeReportDocumentToMarkdown({
      reportTitle: snapshot.title,
      includeReportTitleHeading: false,
      document,
      propertyDisplay,
      chartMode: "bundle",
      assetPrefix: document.documentId,
      usedAssetPaths,
      links: {
        projectId: snapshot.projectId,
        reportId: snapshot.reportId,
        revision: snapshot.revision,
        appOrigin: snapshot.appOrigin,
        basePath: snapshot.basePath,
        documentFilenames,
      },
    });
    const markdownBytes = strToU8(markdown);
    totalBytes += markdownBytes.byteLength;
    assertWithinExportByteBudget(totalBytes);
    files[filename] = markdownBytes;
    for (const asset of assets) {
      const assetBytes = strToU8(asset.content);
      totalBytes += assetBytes.byteLength;
      assertWithinExportByteBudget(totalBytes);
      files[asset.path] = assetBytes;
    }
  }

  const readmeBytes = strToU8(
    buildInboxReadme({ snapshot, entries: readmeEntries }),
  );
  totalBytes += readmeBytes.byteLength;
  assertWithinExportByteBudget(totalBytes);
  files["README.md"] = readmeBytes;

  return createZipArtifact({ filename: `${reportSlug}.zip`, files, mtime });
}

export function buildReportMarkdownExport({
  snapshot,
  mode,
}: {
  snapshot: ReportExportSnapshot;
  mode: "download" | "copy";
}): ReportMarkdownExportArtifact {
  const reportSlug = slugifyFilename(snapshot.title, "report");
  if (mode === "copy") {
    return buildCopyExport({ snapshot, reportSlug });
  }

  if (mode === "download") {
    const mtime = snapshot.editedAt ?? new Date();
    if (snapshot.layout.kind === "default") {
      return buildDefaultDownloadExport({ snapshot, reportSlug, mtime });
    }
    if (snapshot.layout.kind === "inbox") {
      return buildInboxDownloadExport({ snapshot, reportSlug, mtime });
    }
    return assertUnreachable(snapshot.layout);
  }

  return assertUnreachable(mode);
}
