import { isCloudPlan } from "@langfuse/shared";
import { Button } from "@/src/components/design-system/Button/Button";
import { EmptyState } from "@/src/components/illustrations/EmptyState/EmptyState";
import { usePlan } from "@/src/features/entitlements/hooks";
import { useQueryProjectOrOrganization } from "@/src/features/projects/hooks";
import { useIsCloudBillingAvailable } from "@/src/ee/features/billing/utils/isCloudBilling";

const GROUPS_DOCS_HREF =
  "https://langfuse.com/docs/administration/scim-and-org-api";

/**
 * Shown on the Groups settings pages when the organization can open them but
 * its plan does not include groups (`admin-api`).
 */
export function GroupsPlanEmptyState() {
  const plan = usePlan();
  const isCloud = isCloudPlan(plan) ?? false;
  const { organization } = useQueryProjectOrOrganization();
  const isCloudBillingAvailable = useIsCloudBillingAvailable();
  const showBilling =
    isCloud && isCloudBillingAvailable && organization !== null;

  return (
    <EmptyState size="lg">
      <EmptyState.Illustration
        drawing="members"
        motion="subtle"
        backdrop="grid"
        accent="highlight"
      />
      <EmptyState.Title level="h3">
        Groups are not on your plan
      </EmptyState.Title>
      <EmptyState.Description>
        {isCloud
          ? "Give one role to many people. Sync groups from your identity provider with SCIM, or create them here. Included on the Team and Enterprise plans."
          : "Give one role to many people. Sync groups from your identity provider with SCIM, or create them here. Requires the Enterprise plan."}
      </EmptyState.Description>
      <EmptyState.Actions>
        {showBilling && organization ? (
          <Button
            text="View plans"
            href={`/organization/${organization.id}/settings/billing`}
          />
        ) : null}
        <Button
          text="Read the docs"
          variant={showBilling ? "secondary" : "primary"}
          href={GROUPS_DOCS_HREF}
        />
      </EmptyState.Actions>
    </EmptyState>
  );
}
