import type { ReactNode } from "react";
import { maskSecretKey } from "@/src/features/ai-gateway/components/GatewayApiKeysPage/fns/maskSecretKey";

import { CODING_AGENTS } from "../../constants/codingAgents";
import { PLACEHOLDER_KEYS } from "../../constants/placeholderKeys";
import { formatAgentKeys } from "../../fns/formatAgentKeys";
import { installCommand } from "../../fns/installCommand";
import type { ApiKeys, CodingAgent } from "../../types";
import { CopyBlock } from "../CopyBlock/CopyBlock";

type AgentKeysProps = {
  agent: CodingAgent;
  /** null shows placeholders: the keys don't exist in this visit yet. */
  keys: ApiKeys | null;
  baseUrl: string;
  isSecretShown: boolean;
  onToggleSecret: () => void;
  onAfterCopy: () => void;
  /** Laid over the block, e.g. a veil until the keys exist. */
  children?: ReactNode;
};

/** The keys in the coding agent plugin's own form, labelled with where they go, the copy and Show secret right above. */
export function AgentKeys({
  agent,
  keys,
  baseUrl,
  isSecretShown,
  onToggleSecret,
  onAfterCopy,
  children,
}: AgentKeysProps) {
  const { keysTarget } = CODING_AGENTS[agent];
  const keysBlock = formatAgentKeys(agent, {
    ...(keys ?? PLACEHOLDER_KEYS),
    baseUrl,
  });
  // A plugin that takes its keys on the command line installs in the same paste: one block, one copy.
  const withInstall = (code: string) =>
    keysTarget.kind === "command" ? `${installCommand(agent)}\n${code}` : code;
  const block = { ...keysBlock, code: withInstall(keysBlock.code) };
  const shown =
    keys && !isSecretShown
      ? formatAgentKeys(agent, {
          ...keys,
          secretKey: maskSecretKey(keys.secretKey),
          baseUrl,
        }).code
      : keysBlock.code;
  const isFile = keysTarget.kind === "file";
  return (
    <div className="ph-no-capture">
      <CopyBlock
        label={isFile ? "Save as" : "Run in your terminal"}
        file={isFile ? keysTarget.path : undefined}
        copyLabel={isFile ? "Copy file" : "Copy command"}
        block={block}
        shownCode={withInstall(shown)}
        secret={{ isShown: isSecretShown, onToggle: onToggleSecret }}
        isCopyable={keys !== null}
        onAfterCopy={onAfterCopy}
      >
        {children}
      </CopyBlock>
    </div>
  );
}
