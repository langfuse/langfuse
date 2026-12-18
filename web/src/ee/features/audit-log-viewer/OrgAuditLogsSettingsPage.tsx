import { Clock } from "@langfuse/icons";
import { PlanLockedPage } from "@/src/features/plan-locks/components/PlanLockedPage/PlanLockedPage";
import Header from "@/src/components/layouts/header";
import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Button } from "@/src/components/design-system/Button/Button";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";
import { AccessLoggingSwitch } from "@/src/ee/features/access-audit-log/components/AccessLoggingSwitch";
import { useShowAccessLoggingSetting } from "@/src/ee/features/access-audit-log/hooks/useShowAccessLoggingSetting";
import { ConnectedAuditLogsTable } from "@/src/ee/features/audit-log-viewer/AuditLogsTable/ConnectedAuditLogsTable";
import { useHasEntitlement } from "@/src/features/entitlements/hooks";
import { useHasOrganizationAccess } from "@/src/features/rbac/utils/checkOrganizationAccess";

const SCHEDULED_EXPORT_DESCRIPTION =
  "Send the audit logs of this organization and all its projects to your storage on a schedule.";

export function OrgAuditLogsSettingsPage(props: { orgId: string }) {
  const hasAccess = useHasOrganizationAccess({
    organizationId: props.orgId,
    scope: "orgAuditLogs:read",
  });
  const hasEntitlement = useHasEntitlement("audit-logs");
  const showAccessLogging = useShowAccessLoggingSetting();
  const canManageScheduledExport = useHasOrganizationAccess({
    organizationId: props.orgId,
    scope: "orgAuditLogExport:CRUD",
  });
  // Not gated on the plan: after a downgrade the export page is still where the
  // stored export can be deleted.
  const showScheduledExport = canManageScheduledExport;

  const body = (() => {
    if (!hasAccess) {
      return (
        <Banner title="Access denied">
          Contact your organization administrator to request access.
        </Banner>
      );
    }
    if (!hasEntitlement) {
      return (
        <PlanLockedPage lock="audit-logs">
          <p className="text-muted-foreground text-sm">
            Audit logs are an Enterprise feature. Upgrade your plan to track all
            changes made to your organization.
          </p>
        </PlanLockedPage>
      );
    }
    return <ConnectedAuditLogsTable.Organization orgId={props.orgId} />;
  })();

  return (
    <div className="flex flex-col gap-6">
      {(showAccessLogging || showScheduledExport) && (
        <div>
          <Header
            title={showAccessLogging ? "Access Logging" : "Scheduled export"}
          />
          <div className="flex items-center gap-2">
            {showAccessLogging ? (
              <div className="min-w-0 flex-1">
                <AccessLoggingSwitch orgId={props.orgId} />
              </div>
            ) : (
              <p className="text-muted-foreground min-w-0 flex-1 text-sm">
                {SCHEDULED_EXPORT_DESCRIPTION}
              </p>
            )}
            {showScheduledExport && (
              <Tooltip label={SCHEDULED_EXPORT_DESCRIPTION}>
                {({ getTriggerProps }) => (
                  <span {...getTriggerProps()}>
                    <Button
                      text="Scheduled export"
                      icon={Clock}
                      variant="outline"
                      href={`/organization/${props.orgId}/settings/audit-log-export`}
                    />
                  </span>
                )}
              </Tooltip>
            )}
          </div>
        </div>
      )}
      <div>
        <Header title="Organization Audit Logs" />
        <p className="text-muted-foreground mb-2 text-sm">
          Track who changed what in your organization and when. Monitor
          organization settings, project creation/deletion, and membership
          changes over time.
        </p>
        {body}
      </div>
    </div>
  );
}
