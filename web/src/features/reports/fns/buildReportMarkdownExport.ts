import { strToU8, zipSync } from "fflate";
import { type z } from "zod";
import { type ReportLayoutSchema } from "../schema";
import { getReportProperties } from "./getReportProperties";
import {
  type ReportExportDocument,
  serializeReportDocumentToMarkdown,
} from "./serializeReportDocumentToMarkdown";

export type ReportExportSnapshot = {
  reportId: string;
  title: string;
  revision: number;
  editedAt: Date | null;
  layout: z.output<typeof ReportLayoutSchema>;
  documents: ReportExportDocument[];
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

function slugifyFilename(value: string, fallback: string): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return slug || fallback;
}

function escapeTableCell(value: string): string {
  return value
    .replace(/\r?\n/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\\/g, "\\\\")
    .replace(/\|/g, "\\|");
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

function buildInboxReadme({
  snapshot,
  entries,
}: {
  snapshot: ReportExportSnapshot;
  entries: { filename: string; document: ReportExportDocument }[];
}): string {
  const lines: string[] = [`# ${snapshot.title}`];
  if (entries.length === 0) {
    lines.push("_This Inbox has no visible documents._");
    return `${lines.join("\n\n")}\n`;
  }

  const propertyDisplay =
    snapshot.layout.kind === "inbox"
      ? snapshot.layout.propertyDisplay
      : undefined;
  const propertyColumns =
    propertyDisplay?.map(({ key, label }) => ({ key, label })) ??
    Array.from(
      new Set(
        entries.flatMap(({ document }) =>
          getReportProperties(document.properties, undefined).map(
            ({ key }) => key,
          ),
        ),
      ),
      (key) => ({ key, label: key }),
    );

  const headers = ["Document", ...propertyColumns.map(({ label }) => label)];
  const separator = headers.map(() => "---");
  const rows = entries.map(({ filename, document }) => {
    const props = new Map(
      getReportProperties(document.properties, propertyDisplay).map((entry) => [
        entry.key,
        entry.text ?? "",
      ]),
    );
    const link = `[${escapeTableCell(document.title)}](./${filename})`;
    return [
      link,
      ...propertyColumns.map(({ key }) =>
        escapeTableCell(props.get(key) ?? ""),
      ),
    ];
  });

  lines.push(
    [
      `| ${headers.map(escapeTableCell).join(" | ")} |`,
      `| ${separator.join(" | ")} |`,
      ...rows.map((row) => `| ${row.join(" | ")} |`),
    ].join("\n"),
  );
  return `${lines.join("\n\n")}\n`;
}

export function buildReportMarkdownExport({
  snapshot,
  mode,
}: {
  snapshot: ReportExportSnapshot;
  mode: "download" | "copy";
}): ReportMarkdownExportArtifact {
  const reportSlug = slugifyFilename(snapshot.title, "report");
  const mtime = snapshot.editedAt ?? new Date();
  const propertyDisplay =
    snapshot.layout.kind === "inbox"
      ? snapshot.layout.propertyDisplay
      : undefined;

  if (mode === "copy") {
    const document = snapshot.documents[0];
    if (!document) {
      return {
        kind: "markdown",
        filename: `${reportSlug}.md`,
        markdown: `# ${snapshot.title}\n\n_This Inbox has no visible documents._\n`,
      };
    }
    const { markdown } = serializeReportDocumentToMarkdown({
      reportTitle: snapshot.title,
      includeReportTitleHeading: snapshot.layout.kind === "default",
      document,
      propertyDisplay,
      chartMode: "inline",
      assetPrefix: "",
      usedAssetPaths: new Set(),
    });
    return {
      kind: "markdown",
      filename: `${reportSlug}.md`,
      markdown,
    };
  }

  if (snapshot.layout.kind === "default") {
    const document = snapshot.documents[0];
    if (!document) {
      return {
        kind: "markdown",
        filename: `${reportSlug}.md`,
        markdown: `# ${snapshot.title}\n`,
      };
    }
    const { markdown, assets } = serializeReportDocumentToMarkdown({
      reportTitle: snapshot.title,
      includeReportTitleHeading: true,
      document,
      propertyDisplay: undefined,
      chartMode: "bundle",
      assetPrefix: "",
      usedAssetPaths: new Set(),
    });
    if (assets.length === 0) {
      return {
        kind: "markdown",
        filename: `${reportSlug}.md`,
        markdown,
      };
    }
    const files: Record<string, Uint8Array> = {
      [`${reportSlug}.md`]: strToU8(markdown),
    };
    for (const asset of assets) {
      files[asset.path] = strToU8(asset.content);
    }
    return {
      kind: "zip",
      filename: `${reportSlug}.zip`,
      bytes: zipSync(files, { level: 6, mtime }),
    };
  }

  const usedFilenames = new Set<string>(["README.md"]);
  const usedAssetPaths = new Set<string>();
  const files: Record<string, Uint8Array> = {};
  const readmeEntries: { filename: string; document: ReportExportDocument }[] =
    [];

  for (const [index, document] of snapshot.documents.entries()) {
    const filename = allocateDocumentFilename(index, document, usedFilenames);
    const { markdown, assets } = serializeReportDocumentToMarkdown({
      reportTitle: snapshot.title,
      includeReportTitleHeading: false,
      document,
      propertyDisplay,
      chartMode: "bundle",
      assetPrefix: document.documentId,
      usedAssetPaths,
    });
    files[filename] = strToU8(markdown);
    for (const asset of assets) {
      files[asset.path] = strToU8(asset.content);
    }
    readmeEntries.push({ filename, document });
  }

  files["README.md"] = strToU8(
    buildInboxReadme({ snapshot, entries: readmeEntries }),
  );

  return {
    kind: "zip",
    filename: `${reportSlug}.zip`,
    bytes: zipSync(files, { level: 6, mtime }),
  };
}
