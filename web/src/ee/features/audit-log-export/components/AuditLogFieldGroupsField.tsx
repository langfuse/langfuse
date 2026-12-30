import {
  AUDIT_LOG_EXPORT_CORE_FIELDS,
  AUDIT_LOG_EXPORT_FIELD_GROUPS,
  AUDIT_LOG_EXPORT_GROUP_FIELDS,
  type AuditLogExportFieldGroup,
} from "@langfuse/shared";
import { BlobStorageSettingsCard } from "@/src/features/blobstorage-integration/components/BlobStorageSettingsCard";
import {
  ExportFieldGroupTable,
  type ExportFieldGroupRow,
} from "@/src/features/blobstorage-integration/components/ExportFieldGroupTable";
import {
  type AuditLogExportFieldChange,
  type AuditLogExportFormValues,
} from "@/src/ee/features/audit-log-export/formValues";

const GROUP_LABELS: Record<AuditLogExportFieldGroup, string> = {
  audit_snapshots: "Change snapshots",
  audit_query_details: "Query details",
};

const ROWS: ExportFieldGroupRow[] = [
  {
    key: "audit_core",
    label: "Core",
    columns: AUDIT_LOG_EXPORT_CORE_FIELDS.join(", "),
    required: true,
    value: null,
  },
  ...AUDIT_LOG_EXPORT_FIELD_GROUPS.map((group) => ({
    key: group,
    label: GROUP_LABELS[group],
    columns: AUDIT_LOG_EXPORT_GROUP_FIELDS[group].join(", "),
    required: false,
    value: group,
  })),
];

export function AuditLogFieldGroupsField({
  values,
  onFieldChange,
}: {
  values: AuditLogExportFormValues;
  onFieldChange: AuditLogExportFieldChange;
}) {
  const selected = values.exportFieldGroups ?? [];
  return (
    <BlobStorageSettingsCard
      title="Audit log fields"
      description="Choose which field groups to include. Deselect Change snapshots to leave out the before and after state of changed resources. Core fields are always exported."
    >
      <ExportFieldGroupTable
        rows={ROWS}
        selected={selected}
        onToggle={(value, checked) =>
          onFieldChange(
            "exportFieldGroups",
            AUDIT_LOG_EXPORT_FIELD_GROUPS.filter((group) =>
              group === value ? checked : selected.includes(group),
            ),
          )
        }
      />
    </BlobStorageSettingsCard>
  );
}
