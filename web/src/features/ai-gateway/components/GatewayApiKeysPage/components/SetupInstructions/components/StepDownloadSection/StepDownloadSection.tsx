import { Download } from "@langfuse/icons";

import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Button } from "@/src/components/design-system/Button/Button";
import { GATEWAY_KEY_PLACEHOLDER } from "@/src/features/ai-gateway/constants/agentSetupInstructions";
import type { AgentSetupDownload } from "@/src/features/ai-gateway/types/agentSetupInstructions";
import { downloadAgentSetupFile } from "@/src/features/ai-gateway/components/GatewayApiKeysPage/components/SetupInstructions/components/StepDownloadSection/fns/downloadAgentSetupFile";

type StepDownloadSectionProps = {
  download: AgentSetupDownload;
  /** Prefills the downloaded file with the freshly created key when present. */
  secretKey?: string;
  onAfterDownload?: () => void;
};

export function StepDownloadSection({
  download,
  secretKey,
  onAfterDownload,
}: StepDownloadSectionProps) {
  const hasSecretKey =
    Boolean(secretKey) && download.content.includes(GATEWAY_KEY_PLACEHOLDER);
  const warning = hasSecretKey
    ? download.secretKeyWarning
    : download.placeholderWarning;

  const handleDownload = () => {
    downloadAgentSetupFile({
      filename: download.filename,
      content: download.content,
      mimeType: download.mimeType,
      secretKey,
    });
    onAfterDownload?.();
  };

  return (
    <div className="flex flex-col items-start gap-2">
      <Button
        variant="secondary"
        size="sm"
        icon={Download}
        text={download.label}
        onClick={handleDownload}
      />
      {warning ? <Banner variant="warning">{warning}</Banner> : null}
    </div>
  );
}
