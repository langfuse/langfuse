import { maskSecretKey } from "@/src/features/ai-gateway/components/GatewayApiKeysPage/fns/maskSecretKey";
import { KeyRows } from "../KeyRows/KeyRows";
import { Button } from "@/src/components/design-system/Button/Button";
import { InfoHint } from "@/src/components/design-system/InfoHint/InfoHint";
import { InlineButton } from "@/src/components/design-system/InlineButton/InlineButton";
import { Spinner } from "@/src/components/design-system/Spinner/Spinner";
import { placeholderKeys } from "../../constants/placeholderKeys";
import type { PluginAgent, ProjectKeys, TracingSetupProps } from "../../types";
import { AgentKeys } from "../AgentKeys/AgentKeys";
import { EnvKeys } from "../EnvKeys/EnvKeys";
import { KeysOverlay } from "../KeysOverlay/KeysOverlay";

type KeysFormat =
  | { kind: "env" }
  | { kind: "form" }
  | { kind: "agent"; agent: PluginAgent };

type KeysStepProps = {
  keys: ProjectKeys;
  projectId: string;
  format: KeysFormat;
  baseUrl: string;
  keyHint: TracingSetupProps["keyHint"];
  manageKeysHref: string;
  /** The secret shown in full. */
  isSecretShown: boolean;
  onToggleSecret: () => void;
  onCreateKeys: () => void;
  onRetryKeys: () => void;
  onAfterCopy: (scope: "all" | "row") => void;
};

/** The keys in the form this setup needs: placeholders under a veil until they exist, the real ones once made in this visit. */
export function KeysStep(props: KeysStepProps) {
  const { keys, format, baseUrl, isSecretShown, onToggleSecret, onAfterCopy } =
    props;
  const isReady = keys.status === "ready";
  const values = isReady ? keys.keys : null;
  // One tree for every state, so the veil fades out in place when the keys arrive.
  const overlay = (
    <KeysOverlay isHidden={isReady}>
      <OverlayContent
        keys={keys}
        keyHint={props.keyHint}
        manageKeysHref={props.manageKeysHref}
        onCreateKeys={props.onCreateKeys}
        onRetryKeys={props.onRetryKeys}
      />
    </KeysOverlay>
  );
  const placeholder = placeholderKeys(props.projectId);
  const { publicKey, secretKey } = values ?? placeholder;
  // The key the setup makes: what it can do, beside the key as it's made and once it's there.
  const isSetupKey = keys.status === "creating" || isReady;
  return (
    <div className="flex flex-col gap-2">
      {format.kind === "form" && (
        <div className="ph-no-capture flex flex-col gap-2">
          <p className="text-muted-foreground text-xs">
            Select the matching host, paste each key into its field and save.
          </p>
          <div className="relative">
            <KeyRows
              rows={[
                { label: "Langfuse host", value: baseUrl, shown: baseUrl },
                {
                  label: "Public key",
                  value: publicKey,
                  shown: publicKey,
                },
                {
                  label: "Secret key",
                  value: secretKey,
                  shown: values
                    ? maskSecretKey(values.secretKey)
                    : placeholder.secretKey,
                },
              ]}
              isCopyable={isReady}
              onAfterCopy={() => onAfterCopy("row")}
            />
            {overlay}
          </div>
        </div>
      )}
      {format.kind === "env" && (
        <EnvKeys
          keys={values}
          placeholder={placeholder}
          baseUrl={baseUrl}
          isSecretShown={isSecretShown}
          onToggleSecret={onToggleSecret}
          onAfterCopy={onAfterCopy}
        >
          {overlay}
        </EnvKeys>
      )}
      {format.kind === "agent" && (
        <AgentKeys
          agent={format.agent}
          keys={values}
          placeholder={placeholder}
          baseUrl={baseUrl}
          isSecretShown={isSecretShown}
          onToggleSecret={onToggleSecret}
          onAfterCopy={() => onAfterCopy("all")}
        >
          {overlay}
        </AgentKeys>
      )}
      {isSetupKey ? (
        <p className="text-muted-foreground flex items-center gap-1 text-xs">
          {props.keyHint.tooltip.label}
          <InfoHint
            label={props.keyHint.tooltip.label}
            content={props.keyHint.tooltip.text}
          />
        </p>
      ) : null}
    </div>
  );
}

/** What the veil says for each state the keys can be in. */
function OverlayContent({
  keys,
  keyHint,
  manageKeysHref,
  onCreateKeys,
  onRetryKeys,
}: Pick<
  KeysStepProps,
  "keys" | "keyHint" | "manageKeysHref" | "onCreateKeys" | "onRetryKeys"
>) {
  const manageKeys = (
    <InlineButton text="Manage API keys" href={manageKeysHref} />
  );
  switch (keys.status) {
    case "loading":
      return <Spinner size="sm" variant="muted" />;
    case "none":
      return (
        <div className="flex flex-wrap items-center justify-center gap-2">
          <p className="text-sm">This project has no API keys yet.</p>
          <Button text="Create API keys" size="sm" onClick={onCreateKeys} />
          <InfoHint
            label={keyHint.tooltip.label}
            content={keyHint.tooltip.text}
          />
        </div>
      );
    // Kept as the veil fades out on "ready", so the last message goes with it.
    case "creating":
    case "ready":
      return (
        <p
          role="status"
          className="text-muted-foreground flex items-center gap-1.5 text-sm"
        >
          <Spinner size="xs" variant="muted" />
          Creating your {keyHint.roleName} key
        </p>
      );
    case "existing":
      return (
        <>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <p className="text-sm">This project already has API keys.</p>
            <Button text="Create new keys" size="sm" onClick={onCreateKeys} />
          </div>
          <p className="text-muted-foreground text-xs">
            Or use one you saved, from {manageKeys}.
          </p>
        </>
      );
    case "error":
      return (
        <>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <p className="text-sm">
              The API keys of this project could not be read.
            </p>
            <Button text="Try again" size="sm" onClick={onRetryKeys} />
          </div>
          <p className="text-muted-foreground text-xs">
            Or use keys you saved, from {manageKeys}.
          </p>
        </>
      );
    case "noAccess":
      return (
        <>
          <p className="text-sm">
            Only project owners and admins can create API keys.
          </p>
          {/* no Manage API keys link: it shows no secrets, and viewers can't open it */}
          <p className="text-muted-foreground text-xs">
            Ask one for a key pair, or use one you saved.
          </p>
        </>
      );
  }
}
