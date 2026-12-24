import { useState } from "react";
import { expect, fn, screen, userEvent, waitFor, within } from "storybook/test";

import preview from "../../../../../.storybook/preview";
import {
  MembersSettingsTable,
  type MembersSettingsTableRow,
} from "./MembersSettingsTable";

const meta = preview.meta({ component: MembersSettingsTable });

const members: MembersSettingsTableRow[] = [
  {
    user: { name: "Ada Lovelace", image: null },
    email: "ada@example.com",
    providers: ["google"],
    createdAt: new Date("2026-09-01"),
    orgRole: "ADMIN",
    groupRoles: [],
    featurePreviews: null,
    featurePreviewManagement: null,
    meta: { userId: "user-1", orgMembershipId: "membership-1" },
  },
  {
    user: { name: "Grace Hopper", image: null },
    email: "grace@example.com",
    providers: ["github"],
    createdAt: new Date("2026-08-14"),
    orgRole: "MEMBER",
    groupRoles: [
      {
        groupId: "group-1",
        groupName: "platform-admins",
        groupSource: "SCIM",
        memberCount: 12,
        memberPreview: [],
        role: "ADMIN",
        level: "organization",
      },
    ],
    featurePreviews: null,
    featurePreviewManagement: null,
    meta: { userId: "user-2", orgMembershipId: "membership-2" },
  },
  {
    user: { name: "Katherine Johnson", image: null },
    email: "katherine@example.com",
    providers: [],
    createdAt: new Date("2026-07-03"),
    orgRole: "VIEWER",
    groupRoles: [],
    featurePreviews: null,
    featurePreviewManagement: null,
    meta: { userId: "user-3", orgMembershipId: "membership-3" },
  },
  {
    user: { name: "Margaret Hamilton", image: null },
    email: "margaret@example.com",
    providers: ["google", "github"],
    createdAt: new Date("2026-06-21"),
    orgRole: "ADMIN",
    groupRoles: [],
    featurePreviews: null,
    featurePreviewManagement: null,
    meta: { userId: "user-4", orgMembershipId: "membership-4" },
  },
  {
    user: { name: "Dorothy Vaughan", image: null },
    email: "dorothy@example.com",
    providers: ["email"],
    createdAt: new Date("2026-05-09"),
    orgRole: "MEMBER",
    groupRoles: [],
    featurePreviews: null,
    featurePreviewManagement: null,
    meta: { userId: "user-5", orgMembershipId: "membership-5" },
  },
];

export const Default = meta.story({
  args: {
    orgId: "org-1",
    hasOrgCudAccess: true,
    canSeeOrgGroups: true,
    canSeeProjectGroups: true,
    hasProjectCudAccess: false,
    canManageOrgOwnership: true,
    canManageProjectOwnership: true,
    isAiGatewayEnabled: true,
    isGroupsEnabled: true,
    projectRolesEntitlement: true,
    showFeaturePreviews: false,
    updatingOrgRoleMembershipIds: new Set(),
    updatingProjectRoleMembershipIds: new Set(),
    onDelete: fn(),
    onUpdateOrgRole: fn(),
    onUpdateProjectRole: fn(),
    search: { value: "", onChange: fn() },
    roleFilter: { value: [], onChange: fn() },
    toolbarActions: [
      { id: "add-member", label: "Add new member", onClick: fn() },
    ],
    pagination: {
      mode: "offset",
      totalCount: 5,
      state: { pageIndex: 0, pageSize: 10 },
      onChange: fn(),
    },
    data: { status: "success", data: members },
  },
});

export const AdminViewingOwner = meta.story({
  name: "(Test) Admin cannot change or remove an owner",
  args: {
    ...Default.input.args,
    canManageOrgOwnership: false,
    orgOwnerCount: 2,
    data: {
      status: "success",
      data: [
        {
          user: { name: "Barbara Liskov", image: null },
          email: "barbara@example.com",
          providers: ["email"],
          createdAt: new Date("2026-04-02"),
          orgRole: "OWNER",
          groupRoles: [],
          featurePreviews: null,
          featurePreviewManagement: null,
          meta: { userId: "user-6", orgMembershipId: "membership-6" },
        },
        ...members,
      ],
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const openRoleDialogFor = async (name: RegExp) => {
      const row = within(canvas.getByRole("row", { name }));
      await userEvent.click(
        row.getByRole("button", { name: /Open role details/ }),
      );
      return within(await screen.findByRole("dialog"));
    };

    const owner = await openRoleDialogFor(/Barbara Liskov/);
    await expect(owner.getByRole("combobox")).toBeDisabled();
    await expect(owner.getByRole("button", { name: "Save" })).toBeDisabled();
    await userEvent.click(owner.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    const ownerRow = within(
      canvas.getByRole("row", { name: /Barbara Liskov/ }),
    );
    await userEvent.click(
      ownerRow.getByRole("button", { name: "Open actions menu" }),
    );
    const ownerRemoveItem = await screen.findByRole("menuitem", {
      name: "Remove member",
    });
    await expect(ownerRemoveItem).toHaveAttribute("aria-disabled", "true");
    await userEvent.keyboard("{Escape}");

    const admin = await openRoleDialogFor(/Ada Lovelace/);
    await expect(admin.getByRole("combobox")).toBeEnabled();
  },
});

export const FilteredByRole = meta.story({
  args: {
    orgId: "org-1",
    hasOrgCudAccess: true,
    canSeeOrgGroups: true,
    canSeeProjectGroups: true,
    hasProjectCudAccess: false,
    canManageOrgOwnership: true,
    canManageProjectOwnership: true,
    isAiGatewayEnabled: true,
    isGroupsEnabled: true,
    projectRolesEntitlement: true,
    showFeaturePreviews: false,
    updatingOrgRoleMembershipIds: new Set(),
    updatingProjectRoleMembershipIds: new Set(),
    onDelete: fn(),
    onUpdateOrgRole: fn(),
    onUpdateProjectRole: fn(),
    search: { value: "", onChange: fn() },
    roleFilter: { value: ["OWNER", "ADMIN"], onChange: fn() },
    toolbarActions: [
      { id: "add-member", label: "Add new member", onClick: fn() },
    ],
    pagination: {
      mode: "offset",
      totalCount: 2,
      state: { pageIndex: 0, pageSize: 10 },
      onChange: fn(),
    },
    data: {
      status: "success",
      data: members.filter((member) => member.orgRole === "ADMIN"),
    },
  },
});

export const Loading = meta.story({
  args: {
    orgId: "org-1",
    hasOrgCudAccess: true,
    canSeeOrgGroups: true,
    canSeeProjectGroups: true,
    hasProjectCudAccess: false,
    canManageOrgOwnership: true,
    canManageProjectOwnership: true,
    isAiGatewayEnabled: true,
    isGroupsEnabled: true,
    projectRolesEntitlement: true,
    showFeaturePreviews: false,
    updatingOrgRoleMembershipIds: new Set(),
    updatingProjectRoleMembershipIds: new Set(),
    onDelete: fn(),
    onUpdateOrgRole: fn(),
    onUpdateProjectRole: fn(),
    search: { value: "", onChange: fn() },
    roleFilter: { value: [], onChange: fn() },
    toolbarActions: [
      { id: "add-member", label: "Add new member", onClick: fn() },
    ],
    pagination: {
      mode: "offset",
      totalCount: null,
      state: { pageIndex: 0, pageSize: 10 },
      onChange: fn(),
    },
    data: { status: "loading" },
  },
});

const groupMember: MembersSettingsTableRow = {
  user: { name: "Vera Viewer", image: null },
  email: "vera@example.com",
  providers: ["okta"],
  createdAt: new Date("2026-10-01"),
  orgRole: "VIEWER",
  projectRole: "VIEWER",
  groupRoles: [
    {
      groupId: "group-admins",
      groupName: "langfuse-org-admins",
      groupSource: "SCIM",
      memberCount: 4,
      memberPreview: [],
      role: "ADMIN",
      level: "organization",
    },
    {
      groupId: "group-maintainers",
      groupName: "llm-app-maintainers",
      groupSource: "MANUAL",
      memberCount: 17,
      memberPreview: [],
      role: "MEMBER",
      level: "project",
    },
  ],
  featurePreviews: null,
  featurePreviewManagement: null,
  meta: { userId: "user-7", orgMembershipId: "membership-7" },
};

export const EffectiveRoleFromGroup = meta.story({
  name: "(Test) A group raises the effective role",
  args: {
    ...Default.input.args,
    data: { status: "success", data: [groupMember, ...members] },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const vera = within(canvas.getByRole("row", { name: /Vera Viewer/ }));
    await expect(
      vera.getByRole("button", {
        name: "Admin, From langfuse-org-admins. Open role details",
      }),
    ).toBeInTheDocument();
  },
});

export const ProjectMembersWithGroups = meta.story({
  args: {
    ...Default.input.args,
    project: { id: "project-1", name: "LLM app" },
    hasProjectCudAccess: true,
    data: { status: "success", data: [groupMember, ...members] },
  },
});

export const TestRoleDialogStaysOpenOnSaveError = meta.story({
  name: "(Test) Role dialog stays open and shows inline error across pending table updates",
  args: {
    ...Default.input.args,
  },
  render: (args) => {
    const [updatingIds, setUpdatingIds] = useState<Set<string>>(
      () => new Set(),
    );
    return (
      <MembersSettingsTable
        {...args}
        updatingOrgRoleMembershipIds={updatingIds}
        onUpdateOrgRole={async (member) => {
          const id = member.meta.orgMembershipId;
          setUpdatingIds((current) => new Set(current).add(id));
          try {
            await new Promise((resolve) => setTimeout(resolve, 20));
            throw new Error("Cannot remove the last owner of an organization.");
          } finally {
            setUpdatingIds((current) => {
              const next = new Set(current);
              next.delete(id);
              return next;
            });
          }
        }}
      />
    );
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const adaRow = within(canvas.getByRole("row", { name: /Ada Lovelace/ }));
    await userEvent.click(
      adaRow.getByRole("button", { name: /Open role details/ }),
    );
    const dialogElement = await screen.findByRole("dialog");
    await waitFor(() => expect(dialogElement).toBeVisible());
    const dialog = within(dialogElement);
    await userEvent.click(dialog.getByRole("combobox"));
    await userEvent.click(
      await screen.findByRole("option", { name: /^Member/ }),
    );
    await userEvent.click(dialog.getByRole("button", { name: "Save" }));

    await expect(await dialog.findByRole("alert")).toHaveTextContent(
      "Cannot remove the last owner of an organization.",
    );
    await expect(screen.getByRole("dialog")).toBeVisible();
  },
});
