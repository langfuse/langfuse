import { useId, useRef, useState, type ReactNode } from "react";

import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { Input } from "@/src/components/design-system/fields/Input/Input";
import {
  api,
  reportNonTrpcError,
  reportTrpcErrorWithoutToast,
} from "@/src/utils/api";

/** ApiKeyNameDialogController renames an organization's API key through apiKeys.update */
export function ApiKeyNameDialogController({
  children,
}: {
  children: (control: {
    openDialog: (apiKey: NamedApiKey) => void;
  }) => ReactNode;
}) {
  const utils = api.useUtils();
  const instance = useRef(0);
  const updateApiKey = api.apiKeys.update.useMutation({
    onSuccess: () =>
      Promise.all([
        utils.apiKeys.invalidate(),
        utils.projectApiKeys.invalidate(),
        utils.organizationApiKeys.invalidate(),
      ]),
    onError: (error) => reportTrpcErrorWithoutToast(error, "api-keys"),
  });

  return (
    <DialogController<NamedApiKey & { instance: number }>
      onBeforeClose={() => !updateApiKey.isPending}
      onDismiss={updateApiKey.reset}
      renderDialog={({ state, closeDialog }) => (
        <ApiKeyNameDialog
          key={state.instance}
          apiKey={state}
          error={updateApiKey.error?.message}
          isPending={updateApiKey.isPending}
          onSave={async (name) => {
            try {
              await updateApiKey.mutateAsync({
                ...state.target,
                id: state.id,
                name,
              });
              closeDialog();
            } catch (error) {
              reportNonTrpcError(error, "api-keys");
            }
          }}
        />
      )}
    >
      {({ openDialog }) =>
        children({
          openDialog: (apiKey) =>
            openDialog({ ...apiKey, instance: ++instance.current }),
        })
      }
    </DialogController>
  );
}

/** ApiKeyNameDialog edits one key's name */
function ApiKeyNameDialog({
  apiKey,
  error,
  isPending,
  onSave,
}: {
  apiKey: NamedApiKey;
  error?: string;
  isPending: boolean;
  onSave: (name: string) => Promise<void>;
}) {
  const inputId = useId();
  const [name, setName] = useState(apiKey.name ?? "");

  return (
    <Dialog
      title="Edit API key name"
      actions={[
        {
          label: "Save",
          loading: isPending,
          disabled: name === (apiKey.name ?? ""),
          onClick: () => onSave(name),
        },
      ]}
    >
      <Dialog.Body>
        <div className="grid gap-2">
          <label htmlFor={inputId} className="text-sm leading-none font-bold">
            Name
          </label>
          <Input
            id={inputId}
            value={name}
            onChange={(event) => setName(event.target.value)}
            disabled={isPending}
            error={Boolean(error)}
            autoFocus
          />
        </div>
        {error && <p className="text-destructive">{error}</p>}
      </Dialog.Body>
    </Dialog>
  );
}

/** NamedApiKey is the key a rename applies to, with the scope it is authorized against */
type NamedApiKey = { id: string; name: string | null; target: ApiKeyTarget };

/** ApiKeyTarget is a key's scope and the organization, project or user that scope needs */
export type ApiKeyTarget =
  | { scope: "ORGANIZATION"; orgId: string }
  | { scope: "PROJECT"; projectId: string }
  | { scope: "USER"; orgId: string; userId: string };
