"use client";

import * as React from "react";
import { DropdownIndicator } from "@/src/components/design-system/DropdownIndicator/DropdownIndicator";
import type { OrganizationDropdownMenu } from "@/src/components/OrganizationDropdownMenu/OrganizationDropdownMenu";
import { ControlledOrganizationDropdownMenu } from "@/src/components/OrganizationDropdownMenu/ControlledOrganizationDropdownMenu";
import { useOrgProjectSwitchPaths } from "@/src/features/projects/hooks";

type OrganizationOption = Extract<
  React.ComponentProps<typeof OrganizationDropdownMenu>,
  { state: "loaded" }
>["organizations"][number];

function SidebarOrganizationSwitcher({
  organization,
  organizations,
  canCreateOrganizations,
  open,
  onOpenChange,
  activeItemId,
  onActiveItemChange,
}: {
  organization: { id: string; name: string };
  organizations: OrganizationOption[] | null;
  canCreateOrganizations: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  activeItemId: string | null;
  onActiveItemChange: (itemId: string | null) => void;
}) {
  const { getOrgPath } = useOrgProjectSwitchPaths();

  return (
    <div className="flex min-w-0 flex-1 group-data-[collapsible=icon]:hidden">
      <ControlledOrganizationDropdownMenu
        {...(organizations
          ? { state: "loaded", organizations }
          : { state: "loading" })}
        canCreateOrganizations={canCreateOrganizations}
        getOrgPath={getOrgPath}
        currentOrganizationId={organization.id}
        open={open}
        onOpenChange={onOpenChange}
        activeItemId={activeItemId}
        onActiveItemChange={onActiveItemChange}
      >
        {({ getTriggerProps }) => (
          <button
            type="button"
            className="text-primary -ml-3.5 flex h-6 min-w-0 flex-1 items-center gap-1.5 py-0 pr-2 pl-3 text-sm"
            {...getTriggerProps()}
          >
            <span
              className="ph-no-capture min-w-0 truncate py-0.5 leading-none font-bold"
              title={organization.name}
            >
              {organization.name}
            </span>
            <span className="ml-auto flex shrink-0">
              <DropdownIndicator direction="up-down" size="sm" color="muted" />
            </span>
          </button>
        )}
      </ControlledOrganizationDropdownMenu>
    </div>
  );
}

export const AppSidebar = {
  OrganizationSwitcher: SidebarOrganizationSwitcher,
};
