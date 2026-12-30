/* eslint-disable @typescript-eslint/no-deprecated -- Legacy UI usage retained during migration to design-system components. */
import { useState } from "react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/src/components/ui/card";
import { showErrorToast } from "@/src/features/notifications/showErrorToast";
import { z } from "zod";
import { parseCsvClient } from "@/src/features/datasets/lib/csv/helpers";
import { DialogBody } from "@/src/components/ui/dialog";
import { Dropzone } from "@/src/components/design-system/Dropzone/Dropzone";
import { FormError } from "@/src/components/design-system/FormError/FormError";
import type { CsvPreviewResult } from "@/src/features/datasets/lib/csv/types";

export const MAX_FILE_SIZE_BYTES = 1024 * 1024 * 1 * 10; // 10MB
const ACCEPTED_FILE_TYPES = ["text/csv"] as const;

const FileSchema = z.object({
  type: z.enum([...ACCEPTED_FILE_TYPES]),
  size: z.number().min(1),
});

export const UploadDatasetCsv = ({
  setPreview,
  setCsvFile,
}: {
  setPreview: (preview: CsvPreviewResult | null) => void;
  setCsvFile: (file: File | null) => void;
}) => {
  const [uploadError, setUploadError] = useState<string | null>(null);

  const handleFiles = async (files: File[]) => {
    setUploadError(null);
    const file = files[0];
    if (!file) return;

    const result = FileSchema.safeParse(file);
    if (!result.success) {
      showErrorToast("Invalid file type", "Please select a valid CSV file", {
        operation: "dataset_items.import",
        errorOrigin: "frontend",
        errorCategory: "user_input",
      });
      return;
    }

    if (file.size > MAX_FILE_SIZE_BYTES) {
      showErrorToast("File too large", "Maximum file size is 10MB", {
        operation: "dataset_items.import",
        errorOrigin: "frontend",
        errorCategory: "resource_limit",
      });
      return;
    }

    try {
      const preview = await parseCsvClient(file, {
        isPreview: true,
        collectSamples: true,
      });

      if (preview.columns.length === 0) {
        showErrorToast("Invalid CSV", "CSV must have at least 1 column", {
          operation: "dataset_items.import",
          errorOrigin: "frontend",
          errorCategory: "user_input",
        });
        return;
      }

      if (preview.previewRows.length === 0) {
        setUploadError("Add at least one data row below the header.");
        return;
      }

      setCsvFile(file);
      setPreview(preview);
    } catch (error) {
      showErrorToast(
        "Failed to parse CSV",
        error instanceof Error ? error.message : "Unknown error",
        {
          operation: "dataset_items.import",
          errorOrigin: "frontend",
          errorCategory: "user_input",
        },
      );
    }
  };

  return (
    <DialogBody className="border-t">
      <Card className="h-full items-center justify-center border-none">
        <CardHeader className="text-center">
          <CardTitle className="text-lg">Add items to dataset</CardTitle>
          <CardDescription>
            Add items to dataset by uploading a file, add items manually or via
            our SDKs/API
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Dropzone
            onDrop={handleFiles}
            accept={{ "text/csv": [".csv"] }}
            isDisabled={false}
            maxFiles={1}
            maxSize={MAX_FILE_SIZE_BYTES}
            minSize={undefined}
            onError={(error) => setUploadError(error.message)}
            src={undefined}
            variant="panel"
          />
          <FormError message={uploadError} announce />
        </CardContent>
      </Card>
    </DialogBody>
  );
};
