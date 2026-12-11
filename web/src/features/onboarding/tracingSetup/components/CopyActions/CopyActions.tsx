import { Eye, EyeOff } from "@langfuse/icons";

import { Button } from "@/src/components/design-system/Button/Button";
import { CopyButton } from "../CopyButton/CopyButton";

type CopyActionsProps = {
  /** "Copy .env", "Copy command", "Copy config", "Copy file". */
  copyLabel: string;
  /** What gets copied, in full, secret included. */
  copyValue: string;
  /** With a secret in the block: its Show secret toggle, before the copy. */
  secret?: { isShown: boolean; onToggle: () => void };
  onAfterCopy: () => void;
};

/** A copyable block's actions: Show secret when it holds one, then the copy. */
export function CopyActions({
  copyLabel,
  copyValue,
  secret,
  onAfterCopy,
}: CopyActionsProps) {
  return (
    <>
      {secret && (
        <Button
          text={secret.isShown ? "Hide secret" : "Show secret"}
          icon={secret.isShown ? EyeOff : Eye}
          variant="ghost"
          size="sm"
          onClick={secret.onToggle}
        />
      )}
      <CopyButton
        text={copyLabel}
        value={copyValue}
        onAfterCopy={onAfterCopy}
      />
    </>
  );
}
