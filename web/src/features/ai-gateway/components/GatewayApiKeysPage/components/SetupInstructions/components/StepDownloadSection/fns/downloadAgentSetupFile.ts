import { resolveAgentSetupDownloadContent } from "./resolveAgentSetupDownloadContent";

export function downloadAgentSetupFile(params: {
  filename: string;
  content: string;
  mimeType: string;
  secretKey?: string;
}) {
  const resolved = resolveAgentSetupDownloadContent(
    params.content,
    params.mimeType,
    params.secretKey,
  );
  const blob = new Blob([resolved], {
    type: `${params.mimeType}; charset=utf-8`,
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = params.filename;

  try {
    document.body.appendChild(link);
    link.click();
  } finally {
    link.remove();
    URL.revokeObjectURL(url);
  }
}
