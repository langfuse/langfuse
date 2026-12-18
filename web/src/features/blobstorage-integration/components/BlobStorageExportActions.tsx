import { Button } from "@/src/components/ui/button";

type Action = { onClick: () => void; isPending: boolean };

// The actions on a saved export: upload a test file, start an export now, and
// delete the configuration. Unsaved changes block validating and running.
export const BlobStorageExportActions = ({
  isDirty,
  isConfigured,
  isEnabled,
  validate,
  runNow,
  reset,
}: {
  isDirty: boolean;
  isConfigured: boolean;
  isEnabled: boolean;
  validate: Action;
  runNow: Action & { title: string; confirmMessage: string };
  reset: Action & { confirmMessage: string };
}) => (
  <>
    <Button
      variant="secondary"
      loading={validate.isPending}
      disabled={!isConfigured || isDirty}
      title={
        isDirty
          ? "Please save latest changes before validate"
          : "Test your saved configuration by uploading a small test file to your storage"
      }
      onClick={validate.onClick}
    >
      Validate
    </Button>
    <Button
      variant="secondary"
      loading={runNow.isPending}
      disabled={!isEnabled || isDirty}
      title={
        isDirty
          ? "Please save latest changes before running an export"
          : runNow.title
      }
      onClick={() => {
        if (confirm(runNow.confirmMessage)) runNow.onClick();
      }}
    >
      Run now
    </Button>
    <Button
      variant="ghost"
      loading={reset.isPending}
      disabled={!isConfigured}
      onClick={() => {
        if (confirm(reset.confirmMessage)) reset.onClick();
      }}
    >
      Reset
    </Button>
  </>
);
