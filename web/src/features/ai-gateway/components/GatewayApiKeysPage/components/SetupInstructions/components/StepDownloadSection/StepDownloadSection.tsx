import { useId, useState } from "react";
import { Download } from "@langfuse/icons";

import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Button } from "@/src/components/design-system/Button/Button";
import { Checkbox } from "@/src/components/design-system/Checkbox/Checkbox";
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
  const [isToggleChecked, setIsToggleChecked] = useState(true);
  const toggleId = useId();
  const content =
    download.toggle && !isToggleChecked
      ? download.toggle.uncheckedContent
      : download.content;
  const hasSecretKey =
    Boolean(secretKey) && content.includes(GATEWAY_KEY_PLACEHOLDER);
  const warning = hasSecretKey
    ? download.secretKeyWarning
    : download.placeholderWarning;

  const handleDownload = () => {
    downloadAgentSetupFile({
      filename: download.filename,
      content,
      mimeType: download.mimeType,
      secretKey,
    });
    onAfterDownload?.();
  };

  return (
    <div className="flex flex-col items-start gap-2">
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="secondary"
          size="sm"
          icon={Download}
          text={download.label}
          onClick={handleDownload}
        />
        {download.toggle ? (
          <label
            htmlFor={toggleId}
            className="text-muted-foreground inline-flex cursor-pointer items-center gap-1.5 text-xs select-none"
          >
            <Checkbox
              id={toggleId}
              size="sm"
              checked={isToggleChecked}
              onCheckedChange={(checked) =>
                setIsToggleChecked(checked === true)
              }
            />
            <span>{download.toggle.label}</span>
          </label>
        ) : null}
      </div>
      {warning ? <Banner variant="warning">{warning}</Banner> : null}
    </div>
  );
}
