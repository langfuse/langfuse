import type { ReactNode } from "react";
import { maskSecretKey } from "@/src/features/ai-gateway/components/GatewayApiKeysPage/fns/maskSecretKey";

import { formatEnvKeys } from "../../fns/formatEnvKeys";
import type { ApiKeys } from "../../types";
import { BlockHeader } from "../BlockHeader/BlockHeader";
import { CopyActions } from "../CopyActions/CopyActions";
import type { KeyRowValue } from "../KeyRow/KeyRow";
import { KeyRows } from "../KeyRows/KeyRows";

type EnvKeysProps = {
  /** null shows the placeholder: the keys don't exist in this visit yet. */
  keys: ApiKeys | null;
  placeholder: ApiKeys;
  baseUrl: string;
  isSecretShown: boolean;
  onToggleSecret: () => void;
  onAfterCopy: (scope: "all" | "row") => void;
  /** Laid over the rows, e.g. a veil until the keys exist. */
  children?: ReactNode;
};

function rowsFor(
  keys: ApiKeys | null,
  placeholder: ApiKeys,
  baseUrl: string,
  isSecretShown: boolean,
): KeyRowValue[] {
  const { secretKey: secret, publicKey } = keys ?? placeholder;
  return [
    {
      label: "LANGFUSE_SECRET_KEY",
      value: `LANGFUSE_SECRET_KEY="${secret}"`,
      shown: keys && !isSecretShown ? maskSecretKey(secret) : secret,
    },
    {
      label: "LANGFUSE_PUBLIC_KEY",
      value: `LANGFUSE_PUBLIC_KEY="${publicKey}"`,
      shown: publicKey,
    },
    {
      label: "LANGFUSE_BASE_URL",
      value: `LANGFUSE_BASE_URL="${baseUrl}"`,
      shown: baseUrl,
    },
  ];
}

/** The three .env lines under their header: Show secret and Copy .env right above, each row with its own copy. */
export function EnvKeys({
  keys,
  placeholder,
  baseUrl,
  isSecretShown,
  onToggleSecret,
  onAfterCopy,
  children,
}: EnvKeysProps) {
  return (
    <div className="ph-no-capture flex flex-col gap-2">
      <BlockHeader label="Add to your .env">
        {keys ? (
          <CopyActions
            copyLabel="Copy .env"
            copyValue={formatEnvKeys({ ...keys, baseUrl }).code}
            secret={{ isShown: isSecretShown, onToggle: onToggleSecret }}
            onAfterCopy={() => onAfterCopy("all")}
          />
        ) : null}
      </BlockHeader>
      <div className="relative">
        <KeyRows
          rows={rowsFor(keys, placeholder, baseUrl, isSecretShown)}
          isCopyable={keys !== null}
          onAfterCopy={() => onAfterCopy("row")}
        />
        {children}
      </div>
    </div>
  );
}
