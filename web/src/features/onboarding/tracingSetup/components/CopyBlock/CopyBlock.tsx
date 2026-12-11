import type { ReactNode } from "react";

import { CodeSection } from "@/src/components/design-system/CodeSection/CodeSection";
import { SyntaxHighlight } from "@/src/components/design-system/SyntaxHighlight/SyntaxHighlight";
import type { CodeBlock } from "../../types";
import { BlockHeader } from "../BlockHeader/BlockHeader";
import { CopyActions } from "../CopyActions/CopyActions";

type CopyBlockProps = {
  label: string;
  file?: string;
  copyLabel: string;
  /** What gets copied, in full. */
  block: CodeBlock;
  /** What the block shows when it differs from what gets copied, e.g. a masked secret. */
  shownCode?: string;
  secret?: { isShown: boolean; onToggle: () => void };
  /** Placeholders show no actions, so nothing unusable lands on the clipboard. */
  isCopyable: boolean;
  onAfterCopy: () => void;
  /** Laid over the code, e.g. a veil until the keys exist. */
  children?: ReactNode;
};

/** A code block under its header: what to do and the actions right above it. */
export function CopyBlock({
  label,
  file,
  copyLabel,
  block,
  shownCode,
  secret,
  isCopyable,
  onAfterCopy,
  children,
}: CopyBlockProps) {
  const shown = shownCode ?? block.code;
  return (
    <div className="flex flex-col gap-2">
      <BlockHeader label={label} file={file}>
        {isCopyable ? (
          <CopyActions
            copyLabel={copyLabel}
            copyValue={block.code}
            secret={secret}
            onAfterCopy={onAfterCopy}
          />
        ) : null}
      </BlockHeader>
      <div className="relative">
        <CodeSection
          variant="filled"
          content={shown}
          isCopyable={false}
          shouldWrapLines={false}
        >
          <SyntaxHighlight code={shown} language={block.language}>
            {({ content }) => content}
          </SyntaxHighlight>
        </CodeSection>
        {children}
      </div>
    </div>
  );
}
