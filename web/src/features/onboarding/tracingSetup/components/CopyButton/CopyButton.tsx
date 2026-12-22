import { Check, Copy } from "@langfuse/icons";

import { Button } from "@/src/components/design-system/Button/Button";
import { useCopyToClipboard } from "@/src/hooks/useCopyToClipboard.pure";

type CopyButtonProps = {
  text: string;
  value: string;
  onAfterCopy: () => void;
};

/** A labelled copy button that says "Copied" for a moment, or "Copy failed" when the browser refuses. */
export function CopyButton({ text, value, onAfterCopy }: CopyButtonProps) {
  const { copy, copyStatus } = useCopyToClipboard();
  const isCopied = copyStatus.kind === "copied";
  return (
    <Button
      text={copyText(copyStatus.kind, text)}
      icon={isCopied ? Check : Copy}
      variant="secondary"
      size="sm"
      onClick={() => {
        copy(value)
          .then(onAfterCopy)
          .catch(() => undefined);
      }}
    />
  );
}

function copyText(status: "idle" | "copied" | "failed", text: string): string {
  if (status === "copied") return "Copied";
  if (status === "failed") return "Copy failed";
  return text;
}
