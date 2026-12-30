import { PasswordInput } from "@/src/components/design-system/fields/PasswordInput/PasswordInput";
import { Input } from "@/src/components/design-system/fields/Input/Input";
import { SelectInput } from "@/src/components/design-system/fields/SelectInput/SelectInput";
import { Switch } from "@/src/components/design-system/Switch/Switch";
import {
  GCS_USE_DEFAULT_CREDENTIALS,
  STORAGE_ROLE_WRITE_ACTIONS,
} from "@langfuse/shared";
import { RoleAuthSetupSection } from "@/src/ee/features/storage-role-auth/components/RoleAuthSetupSection";
import { RoleAuthSetupInstructions } from "@/src/ee/features/storage-role-auth/components/RoleAuthSetupInstructions";
import { buildStorageRolePermissionPolicyPreview } from "@/src/ee/features/storage-role-auth/fns/buildStorageRolePermissionPolicyPreview";
import { type RevealableExternalId } from "@/src/ee/features/storage-role-auth/components/types";
import {
  type BlobStorageSharedFieldChange,
  type BlobStorageSharedFieldErrors,
  fieldControlProps,
  type BlobStorageSharedFormValues,
} from "@/src/features/blobstorage-integration/components/formValues";
import { FormField } from "@/src/components/design-system/FormField/FormField";

const ROLE_AUTH_SETUP_DESCRIPTION =
  "Let the Langfuse cross-account role assume your role with this external ID, then grant the role write access to the export prefix. If the bucket uses SSE-KMS, also allow the role to use kms:GenerateDataKey and kms:Decrypt on the key.";

const ROLE_AUTH_UPGRADE_MESSAGE =
  "IAM role auth is not part of your plan. Upgrade to Enterprise to use it.";

const PROVIDER_OPTIONS = [
  { value: "S3" as const, label: "Amazon S3" },
  { value: "S3_COMPATIBLE" as const, label: "S3 Compatible Storage" },
  { value: "AZURE_BLOB_STORAGE" as const, label: "Azure Blob Storage" },
  { value: "GOOGLE_CLOUD_STORAGE" as const, label: "Google Cloud Storage" },
];

type StorageProviderFieldsProps = {
  values: BlobStorageSharedFormValues;
  errors: BlobStorageSharedFieldErrors;
  isSelfHosted: boolean;
  crossAccountRoleArn: string | null;
  roleAuthRequiresUpgrade: boolean;
  externalId: RevealableExternalId;
  onFieldChange: BlobStorageSharedFieldChange;
};

function bucketNameSublabel(
  integrationType: BlobStorageSharedFormValues["type"],
  isGcsDefaultCredentials: boolean,
): string {
  if (integrationType === "AZURE_BLOB_STORAGE") {
    return "Azure container name (3-63 chars, lowercase letters, numbers, and hyphens only)";
  }
  if (isGcsDefaultCredentials) {
    return "GCS bucket name. With default credentials it must be listed in LANGFUSE_BLOB_STORAGE_GCS_ALLOWED_BUCKETS";
  }
  if (integrationType === "GOOGLE_CLOUD_STORAGE") {
    return "GCS bucket name";
  }
  return "The S3 bucket name";
}

function accessKeyIdLabel(
  integrationType: BlobStorageSharedFormValues["type"],
): string {
  if (integrationType === "AZURE_BLOB_STORAGE") return "Storage Account Name";
  if (integrationType === "S3") return "AWS Access Key ID";
  return "Access Key ID";
}

function accessKeyIdSublabel(
  integrationType: BlobStorageSharedFormValues["type"],
  isSelfHosted: boolean,
): string {
  if (integrationType === "AZURE_BLOB_STORAGE") {
    return "Your Azure storage account name";
  }
  if (integrationType === "S3") {
    return isSelfHosted
      ? "Your AWS IAM user access key ID. Leave empty to use host credentials (IAM roles, instance profiles, etc.)"
      : "Your AWS IAM user access key ID";
  }
  return "Access key for your S3-compatible storage";
}

function secretAccessKeyLabel(
  integrationType: BlobStorageSharedFormValues["type"],
): string {
  if (integrationType === "AZURE_BLOB_STORAGE") return "Storage Account Key";
  if (integrationType === "S3") return "AWS Secret Access Key";
  return "Secret Access Key";
}

function secretAccessKeySublabel(
  integrationType: BlobStorageSharedFormValues["type"],
  isSelfHosted: boolean,
): string {
  if (integrationType === "AZURE_BLOB_STORAGE") {
    return "Your Azure storage account access key";
  }
  if (integrationType === "S3") {
    return isSelfHosted
      ? "Your AWS IAM user secret access key. Leave empty to use host credentials (IAM roles, instance profiles, etc.)"
      : "Your AWS IAM user secret access key";
  }
  return "Secret key for your S3-compatible storage";
}

function exportPrefixSublabel(
  integrationType: BlobStorageSharedFormValues["type"],
): string {
  if (integrationType === "AZURE_BLOB_STORAGE") {
    return 'Optional prefix path for exported files in your Azure container (e.g., "langfuse-exports/")';
  }
  if (integrationType === "S3") {
    return 'Optional prefix path for exported files in your S3 bucket (e.g., "langfuse-exports/")';
  }
  return 'Optional prefix path for exported files (e.g., "langfuse-exports/")';
}

function withOptional(label: string, optional: boolean): string {
  return optional ? `${label} (optional)` : label;
}

export const StorageProviderFields = ({
  values,
  errors,
  isSelfHosted,
  crossAccountRoleArn,
  roleAuthRequiresUpgrade,
  externalId,
  onFieldChange,
}: StorageProviderFieldsProps) => {
  const integrationType = values.type ?? "S3";
  const isGcs = integrationType === "GOOGLE_CLOUD_STORAGE";
  const isGcsDefaultCredentials =
    isGcs && values.secretAccessKey === GCS_USE_DEFAULT_CREDENTIALS;
  const authType = values.authType;
  const usesRole = authType === "ROLE_ARN";
  const showAuthTypeSelect =
    integrationType === "S3" &&
    (Boolean(crossAccountRoleArn) || roleAuthRequiresUpgrade || usesRole);
  const isRoleOptionLocked = roleAuthRequiresUpgrade && !usesRole;
  const accessKeyOptional = isSelfHosted && integrationType === "S3";
  const accessKeyLabel = withOptional(
    accessKeyIdLabel(integrationType),
    accessKeyOptional,
  );
  const secretLabel = withOptional(
    secretAccessKeyLabel(integrationType),
    accessKeyOptional,
  );
  const iamRoleSelectOption = isRoleOptionLocked
    ? {
        value: "ROLE_ARN" as const,
        label: "IAM role",
        disabled: true as const,
        disabledReason: ROLE_AUTH_UPGRADE_MESSAGE,
        badges: [{ text: "Enterprise" }],
      }
    : {
        value: "ROLE_ARN" as const,
        label: "IAM role",
      };

  return (
    <>
      <FormField
        label="Storage Provider"
        sublabel="Choose your cloud storage provider"
        error={errors.type}
      >
        {({ id, inputDescribedById }) => (
          <SelectInput
            {...fieldControlProps("type", errors)}
            id={id}
            aria-describedby={inputDescribedById}
            aria-label="Storage Provider"
            value={integrationType}
            onValueChange={(value) => onFieldChange("type", value)}
            placeholder="Select provider"
            options={PROVIDER_OPTIONS}
          />
        )}
      </FormField>

      <FormField
        label={
          integrationType === "AZURE_BLOB_STORAGE"
            ? "Container Name"
            : "Bucket Name"
        }
        sublabel={bucketNameSublabel(integrationType, isGcsDefaultCredentials)}
        error={errors.bucketName}
      >
        {({ id, inputDescribedById }) => (
          <Input
            {...fieldControlProps("bucketName", errors)}
            id={id}
            aria-describedby={inputDescribedById}
            aria-label={
              integrationType === "AZURE_BLOB_STORAGE"
                ? "Container Name"
                : "Bucket Name"
            }
            name="bucketName"
            noCapture
            value={values.bucketName}
            onChange={(event) =>
              onFieldChange("bucketName", event.target.value)
            }
          />
        )}
      </FormField>

      {integrationType !== "S3" && !isGcs ? (
        <FormField
          label="Endpoint URL"
          sublabel={
            integrationType === "AZURE_BLOB_STORAGE"
              ? "Azure Blob Storage endpoint URL (e.g., https://accountname.blob.core.windows.net)"
              : "S3 compatible endpoint URL (e.g., https://play.min.io)"
          }
          error={errors.endpoint}
        >
          {({ id, inputDescribedById }) => (
            <Input
              {...fieldControlProps("endpoint", errors)}
              id={id}
              aria-describedby={inputDescribedById}
              aria-label="Endpoint URL"
              name="endpoint"
              noCapture
              value={values.endpoint || ""}
              onChange={(event) =>
                onFieldChange("endpoint", event.target.value || null)
              }
            />
          )}
        </FormField>
      ) : null}

      {integrationType !== "AZURE_BLOB_STORAGE" && !isGcs ? (
        <FormField
          label="Region"
          sublabel={
            integrationType === "S3"
              ? "AWS region (e.g., us-east-1)"
              : "S3 compatible storage region (e.g. europe-west1, auto)"
          }
          error={errors.region}
        >
          {({ id, inputDescribedById }) => (
            <Input
              {...fieldControlProps("region", errors)}
              id={id}
              aria-describedby={inputDescribedById}
              aria-label="Region"
              name="region"
              value={values.region}
              onChange={(event) => onFieldChange("region", event.target.value)}
            />
          )}
        </FormField>
      ) : null}

      {integrationType === "S3_COMPATIBLE" ? (
        <FormField
          label="Force Path Style"
          sublabel="Enable for MinIO and some other S3 compatible providers"
          error={errors.forcePathStyle}
        >
          {({ id, inputDescribedById }) => (
            <Switch
              id={id}
              aria-describedby={inputDescribedById}
              aria-invalid={errors.forcePathStyle ? true : undefined}
              aria-label="Force Path Style"
              checked={Boolean(values.forcePathStyle)}
              onCheckedChange={(checked) =>
                onFieldChange("forcePathStyle", checked)
              }
            />
          )}
        </FormField>
      ) : null}

      {isGcs && isSelfHosted ? (
        <FormField
          label="Use Application Default Credentials (ADC)"
          sublabel="Write as this deployment's own GCP identity instead of a service account key. The bucket must be listed in LANGFUSE_BLOB_STORAGE_GCS_ALLOWED_BUCKETS."
        >
          {({ id, inputDescribedById }) => (
            <Switch
              id={id}
              aria-describedby={inputDescribedById}
              aria-label="Use Application Default Credentials (ADC)"
              checked={isGcsDefaultCredentials}
              onCheckedChange={(checked) =>
                onFieldChange(
                  "secretAccessKey",
                  checked ? GCS_USE_DEFAULT_CREDENTIALS : "",
                )
              }
            />
          )}
        </FormField>
      ) : null}

      {isGcs && !isGcsDefaultCredentials ? (
        <FormField
          label="GCP Service Account Key (JSON)"
          sublabel="Stored encrypted. Leave empty to keep the saved key, unless you change the bucket. The key needs write access to the bucket."
          error={errors.secretAccessKey}
        >
          {({ id, inputDescribedById }) => (
            <PasswordInput
              {...fieldControlProps("secretAccessKey", errors)}
              id={id}
              aria-describedby={inputDescribedById}
              aria-label="GCP Service Account Key (JSON)"
              name="secretAccessKey"
              placeholder='{"type": "service_account", ...}'
              value={values.secretAccessKey || ""}
              onChange={(event) =>
                onFieldChange("secretAccessKey", event.target.value)
              }
            />
          )}
        </FormField>
      ) : null}

      {showAuthTypeSelect ? (
        <FormField
          label="Authentication"
          sublabel={
            isRoleOptionLocked
              ? ROLE_AUTH_UPGRADE_MESSAGE
              : "An IAM role in your AWS account avoids long-lived access keys"
          }
          error={errors.authType}
        >
          {({ id, inputDescribedById }) => (
            <SelectInput
              {...fieldControlProps("authType", errors)}
              id={id}
              aria-describedby={inputDescribedById}
              aria-label="Authentication"
              value={authType ?? "ACCESS_KEYS"}
              onValueChange={(value) => onFieldChange("authType", value)}
              placeholder="Select authentication"
              options={[
                {
                  value: "ACCESS_KEYS" as const,
                  label: "Access keys",
                },
                iamRoleSelectOption,
              ]}
            />
          )}
        </FormField>
      ) : null}

      {usesRole ? (
        <FormField
          label="Role ARN"
          sublabel="The role Langfuse assumes to write exports to your bucket"
          error={errors.roleArn}
        >
          {({ id, inputDescribedById }) => (
            <Input
              {...fieldControlProps("roleArn", errors)}
              id={id}
              aria-describedby={inputDescribedById}
              aria-label="Role ARN"
              name="roleArn"
              noCapture
              placeholder="arn:aws:iam::123456789012:role/langfuse-export"
              value={values.roleArn ?? ""}
              onChange={(event) => onFieldChange("roleArn", event.target.value)}
            />
          )}
        </FormField>
      ) : null}

      {usesRole && crossAccountRoleArn ? (
        <RoleAuthSetupSection>
          <RoleAuthSetupInstructions
            crossAccountRoleArn={crossAccountRoleArn}
            externalId={externalId}
            permissionPolicy={buildStorageRolePermissionPolicyPreview({
              roleArn: values.roleArn ?? "",
              bucketName: values.bucketName.trim(),
              prefix: values.prefix?.trim(),
              actions: STORAGE_ROLE_WRITE_ACTIONS,
            })}
            description={ROLE_AUTH_SETUP_DESCRIPTION}
          />
        </RoleAuthSetupSection>
      ) : null}

      {!isGcs && !usesRole ? (
        <FormField
          label={accessKeyLabel}
          sublabel={accessKeyIdSublabel(integrationType, isSelfHosted)}
          error={errors.accessKeyId}
        >
          {({ id, inputDescribedById }) => (
            <Input
              {...fieldControlProps("accessKeyId", errors)}
              id={id}
              aria-describedby={inputDescribedById}
              aria-label={accessKeyLabel}
              name="accessKeyId"
              noCapture
              value={values.accessKeyId}
              onChange={(event) =>
                onFieldChange("accessKeyId", event.target.value)
              }
            />
          )}
        </FormField>
      ) : null}

      {!isGcs && !usesRole ? (
        <FormField
          label={secretLabel}
          sublabel={secretAccessKeySublabel(integrationType, isSelfHosted)}
          error={errors.secretAccessKey}
        >
          {({ id, inputDescribedById }) => (
            <PasswordInput
              {...fieldControlProps("secretAccessKey", errors)}
              id={id}
              aria-describedby={inputDescribedById}
              aria-label={secretLabel}
              name="secretAccessKey"
              placeholder="********************"
              value={values.secretAccessKey || ""}
              onChange={(event) =>
                onFieldChange("secretAccessKey", event.target.value)
              }
            />
          )}
        </FormField>
      ) : null}

      <FormField
        label="Export Prefix"
        sublabel={exportPrefixSublabel(integrationType)}
        error={errors.prefix}
      >
        {({ id, inputDescribedById }) => (
          <Input
            {...fieldControlProps("prefix", errors)}
            id={id}
            aria-describedby={inputDescribedById}
            aria-label="Export Prefix"
            name="prefix"
            noCapture
            value={values.prefix}
            onChange={(event) => onFieldChange("prefix", event.target.value)}
          />
        )}
      </FormField>
    </>
  );
};
