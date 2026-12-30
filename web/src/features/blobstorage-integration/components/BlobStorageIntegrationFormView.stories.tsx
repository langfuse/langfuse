import { expect, fn, within } from "storybook/test";

import preview from "../../../../.storybook/preview";
import { type BlobStorageFormValues } from "./formValues";
import { BlobStorageIntegrationFormView } from "./BlobStorageIntegrationFormView";

const exportSourceCtx = {
  isCloud: true,
  enrichedAvailable: true,
  legacyWritesActive: true,
  projectCreatedAt: new Date("2026-06-01T00:00:00.000Z"),
  integrationCreatedAt: null,
};

const externalId = {
  isSet: false,
  value: undefined,
  isLoading: false,
  reveal: fn(),
};

function values(
  overrides: Partial<BlobStorageFormValues>,
): BlobStorageFormValues {
  return {
    type: "S3",
    bucketName: "exports",
    endpoint: null,
    region: "us-east-1",
    authType: "ACCESS_KEYS",
    accessKeyId: "AKIAEXAMPLE",
    roleArn: "",
    secretAccessKey: "",
    prefix: "langfuse-exports/",
    exportFrequency: "daily",
    enabled: true,
    forcePathStyle: false,
    fileType: "JSONL",
    exportMode: "FULL_HISTORY",
    exportStartDate: null,
    exportSource: "EVENTS",
    exportFieldGroups: [],
    compressed: true,
    ...overrides,
  };
}

const meta = preview.meta({
  component: BlobStorageIntegrationFormView,
  args: {
    errors: {},
    isSelfHosted: false,
    exportSourceCtx,
    persistedExportSource: null,
    crossAccountRoleArn: null,
    roleAuthRequiresUpgrade: false,
    externalId,
    isSaving: false,
    onFieldChange: fn(),
    onSubmit: fn(),
    values: values({}),
  },
});

export const S3AccessKeys = meta.story({
  name: "S3 access keys",
});

export const AzureBlobStorage = meta.story({
  name: "Azure Blob Storage",
  args: {
    values: values({
      type: "AZURE_BLOB_STORAGE",
      endpoint: "https://account.blob.core.windows.net",
      region: "auto",
      fileType: "JSON",
      compressed: false,
    }),
  },
});

export const ParquetExport = meta.story({
  name: "Parquet export",
  args: {
    values: values({
      region: "eu-west-1",
      fileType: "PARQUET",
    }),
  },
});

export const CsvExport = meta.story({
  name: "CSV export",
  args: {
    values: values({ fileType: "CSV" }),
  },
});

export const ExportDisabled = meta.story({
  name: "Export disabled",
  args: {
    values: values({
      fileType: "JSON",
      enabled: false,
      compressed: false,
    }),
  },
});

export const ParquetDisablesGzip = meta.story({
  name: "(Test) Parquet keeps a static file type note",
  args: {
    values: values({ fileType: "PARQUET" }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByText("The file format for exported data."),
    ).toBeInTheDocument();
    await expect(
      canvas.getByText(
        "Parquet is a columnar format and is already compressed, so gzip does not apply.",
      ),
    ).toBeInTheDocument();
    await expect(
      canvas.getByRole("switch", { name: "Compress exported files" }),
    ).toBeDisabled();
    await expect(
      canvas.getByRole("switch", { name: "Export enabled" }),
    ).toBeChecked();
    await expect(
      canvas.getByRole("heading", { name: "Observation fields" }),
    ).toBeInTheDocument();
    await expect(
      canvas.getByRole("heading", { name: "Score fields" }),
    ).toBeInTheDocument();
  },
});
